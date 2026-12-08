import Database from 'better-sqlite3'
import { sanitizeRelPath } from './parse.mjs'

// Opens (and migrates) the notes database. `path` may be a file path or
// ':memory:' for tests. WAL mode keeps reads fast under the single writer.
export function openDb(path) {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

// Versioned, idempotent, transactional migration. `config['schema_version']`
// tracks the applied version; its absence means a v1 baseline. Each step runs
// in ONE transaction and is a no-op once already applied, so running migrate
// twice (or on an already-upgraded DB) changes nothing.
export function migrate(db) {
  baselineV1(db)
  if (currentVersion(db) < 2) migrateToV2(db)
}

function currentVersion(db) {
  const row = db.prepare("SELECT value FROM config WHERE key = 'schema_version'").get()
  return row ? Number(row.value) : 1
}

// v1 baseline — the original schema. CREATE ... IF NOT EXISTS makes it safe to
// run against a fresh DB (builds it) or any existing DB (no-op).
function baselineV1(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS config (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id         TEXT PRIMARY KEY,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS links (
      source_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      target_title TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_links_source ON links(source_id);
    CREATE INDEX IF NOT EXISTS idx_links_target ON links(target_title COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS tags (
      note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      tag     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tags_note ON tags(note_id);
    CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag COLLATE NOCASE);

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      title, body, content='notes', content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
      INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, body)
      VALUES ('delete', old.rowid, old.title, old.body);
    END;
    CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, body)
      VALUES ('delete', old.rowid, old.title, old.body);
      INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
  `)
}

// Filename stem from a note name: POSIX-safe, path separators flattened so a
// backfilled name can never climb out of the vault root. Falls back to a
// sensible default so rel_path is always buildable.
function safeStem(name) {
  const flat = String(name ?? '')
    .replace(/[\\/]/g, '-')
    .replace(/[\x00-\x1f]/g, '')
    .trim()
  const safe = sanitizeRelPath(flat)
  return safe || 'Untitled'
}

// Insert ` 1`, ` 2`, ... before the extension of the last path segment.
function bumpRelPath(base, i) {
  const slash = base.lastIndexOf('/')
  const dir = slash < 0 ? '' : base.slice(0, slash + 1)
  const file = slash < 0 ? base : base.slice(slash + 1)
  const dot = file.lastIndexOf('.')
  const stem = dot < 0 ? file : file.slice(0, dot)
  const ext = dot < 0 ? '' : file.slice(dot)
  return `${dir}${stem} ${i}${ext}`
}

// The v1 -> v2 upgrade. Ordering is load-bearing (see inline notes) and the
// whole thing is one transaction: either the DB ends fully at v2 or untouched.
function migrateToV2(db) {
  const tx = db.transaction(() => {
    // 1. New note columns (nullable/defaulted first so backfill can run).
    db.exec(`
      ALTER TABLE notes ADD COLUMN name TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN folder TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN rel_path TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN frontmatter TEXT;
    `)

    // Backfill: name = title, folder = '', rel_path = unique sanitize(name)+'.md'.
    const rows = db.prepare('SELECT rowid, title FROM notes ORDER BY rowid').all()
    const used = new Set()
    const setRow = db.prepare('UPDATE notes SET name = ?, rel_path = ? WHERE rowid = ?')
    for (const r of rows) {
      const name = r.title
      let rel = `${safeStem(name)}.md`
      for (let i = 1; used.has(rel.toLowerCase()); i++) rel = bumpRelPath(`${safeStem(name)}.md`, i)
      used.add(rel.toLowerCase())
      setRow.run(name, rel, r.rowid)
    }

    // Enforce the intended shape: rel_path UNIQUE (NOT NULL is on the columns).
    db.exec('CREATE UNIQUE INDEX idx_notes_rel_path ON notes(rel_path)')
    db.exec("CREATE INDEX idx_notes_folder ON notes(folder)")

    // 2. New vault tables.
    db.exec(`
      CREATE TABLE folders (
        id         INTEGER PRIMARY KEY,
        path       TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE attachments (
        id         TEXT PRIMARY KEY,
        rel_path   TEXT NOT NULL UNIQUE,
        name       TEXT NOT NULL,
        folder     TEXT NOT NULL DEFAULT '',
        mime       TEXT,
        size       INTEGER,
        sha256     TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)

    // 3. Rework links: (source_id, target_raw, target_name). Migrate the old
    //    target_title into target_raw and its lowercased basename into target_name.
    db.exec(`
      CREATE TABLE links_new (
        source_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        target_raw  TEXT NOT NULL,
        target_name TEXT NOT NULL
      );
    `)
    const oldLinks = db.prepare('SELECT source_id, target_title FROM links').all()
    const insLink = db.prepare(
      'INSERT INTO links_new (source_id, target_raw, target_name) VALUES (?, ?, ?)',
    )
    for (const l of oldLinks) insLink.run(l.source_id, l.target_title, basenameKey(l.target_title))
    db.exec(`
      DROP TABLE links;
      ALTER TABLE links_new RENAME TO links;
      CREATE INDEX idx_links_source ON links(source_id);
      CREATE INDEX idx_links_target ON links(target_name COLLATE NOCASE);
    `)

    // 4. Rebuild FTS + triggers to index (name, body). This MUST happen before
    //    dropping `title`, because the old triggers reference title.
    db.exec(`
      DROP TRIGGER notes_ai;
      DROP TRIGGER notes_ad;
      DROP TRIGGER notes_au;
      DROP TABLE notes_fts;

      CREATE VIRTUAL TABLE notes_fts USING fts5(
        name, body, content='notes', content_rowid='rowid'
      );
      CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, name, body) VALUES (new.rowid, new.name, new.body);
      END;
      CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, name, body)
        VALUES ('delete', old.rowid, old.name, old.body);
      END;
      CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, name, body)
        VALUES ('delete', old.rowid, old.name, old.body);
        INSERT INTO notes_fts(rowid, name, body) VALUES (new.rowid, new.name, new.body);
      END;
      INSERT INTO notes_fts(notes_fts) VALUES('rebuild');
    `)

    // Only now, after the FTS/trigger rebuild, is it safe to drop title.
    db.exec('ALTER TABLE notes DROP COLUMN title')

    // 5. Record the applied version.
    db.prepare(
      "INSERT INTO config (key, value) VALUES ('schema_version', '2') " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run()
  })
  tx()
}

// Lowercased basename without a trailing .md — the resolver's name key.
function basenameKey(target) {
  let t = String(target ?? '')
    .split('#')[0]
    .split('|')[0]
    .trim()
    .replace(/\\/g, '/')
  t = t.slice(t.lastIndexOf('/') + 1)
  return t.replace(/\.md$/i, '').toLowerCase()
}
