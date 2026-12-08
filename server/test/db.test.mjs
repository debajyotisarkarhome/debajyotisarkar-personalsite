import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { openDb, migrate } from '../src/db.mjs'

test('openDb creates all tables and is at schema v2', () => {
  const db = openDb(':memory:')
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')")
    .all()
    .map((r) => r.name)
  for (const t of ['config', 'notes', 'links', 'tags', 'notes_fts', 'folders', 'attachments']) {
    assert.ok(names.includes(t), `missing table ${t}: got ${names.join(',')}`)
  }
  const ver = db.prepare("SELECT value FROM config WHERE key = 'schema_version'").get()
  assert.equal(ver.value, '2')
  // v2 notes has name/folder/rel_path/frontmatter and no title
  const cols = db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name)
  for (const c of ['name', 'folder', 'rel_path', 'frontmatter']) {
    assert.ok(cols.includes(c), `notes should have ${c}`)
  }
  assert.ok(!cols.includes('title'), 'notes.title should be dropped')
  // links reworked
  const lcols = db.prepare('PRAGMA table_info(links)').all().map((c) => c.name)
  assert.deepEqual(lcols.sort(), ['source_id', 'target_name', 'target_raw'])
  db.close()
})

test('notes_fts stays in sync on insert (indexes name, body)', () => {
  const db = openDb(':memory:')
  db.prepare(
    'INSERT INTO notes (id, name, rel_path, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('n1', 'Hello', 'Hello.md', 'the quick brown fox', 1, 1)
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'brown'").get().c,
    1,
  )
  // name is indexed now
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'Hello'").get().c,
    1,
  )
  db.close()
})

// Hand-build a v1 database exactly as the current production schema, then
// migrate it. This mirrors the live DB migration on the next deploy.
function buildV1(db) {
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE notes (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE links (
      source_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      target_title TEXT NOT NULL
    );
    CREATE INDEX idx_links_source ON links(source_id);
    CREATE INDEX idx_links_target ON links(target_title COLLATE NOCASE);
    CREATE TABLE tags (
      note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, tag TEXT NOT NULL
    );
    CREATE INDEX idx_tags_note ON tags(note_id);
    CREATE INDEX idx_tags_tag ON tags(tag COLLATE NOCASE);
    CREATE VIRTUAL TABLE notes_fts USING fts5(title, body, content='notes', content_rowid='rowid');
    CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
      INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
    END;
    CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
      INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
  `)
}

test('migrate upgrades a hand-built v1 DB without data loss', () => {
  const db = new Database(':memory:')
  buildV1(db)
  // Precious config that must survive untouched (mirrors prod).
  db.prepare('INSERT INTO config (key, value) VALUES (?, ?)').run('password_hash', 'secret-hash')
  db.prepare('INSERT INTO config (key, value) VALUES (?, ?)').run('jwt_secret', 'abc')
  // Two notes named Zebra (collision) + a link between them.
  db.prepare('INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run('z1', 'Zebra', 'stripes [[Lion]]', 10, 10)
  db.prepare('INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run('z2', 'Zebra', 'another zebra', 20, 20)
  db.prepare('INSERT INTO links (source_id, target_title) VALUES (?, ?)').run('z1', 'Lion')

  migrate(db)

  // schema_version set
  assert.equal(db.prepare("SELECT value v FROM config WHERE key='schema_version'").get().v, '2')
  // config survived
  assert.equal(
    db.prepare("SELECT value v FROM config WHERE key='password_hash'").get().v,
    'secret-hash',
  )
  assert.equal(db.prepare("SELECT value v FROM config WHERE key='jwt_secret'").get().v, 'abc')
  // notes backfilled: name=title, folder='', rel_path deduped
  const n1 = db.prepare('SELECT * FROM notes WHERE id=?').get('z1')
  assert.equal(n1.name, 'Zebra')
  assert.equal(n1.folder, '')
  assert.equal(n1.rel_path, 'Zebra.md')
  const n2 = db.prepare('SELECT * FROM notes WHERE id=?').get('z2')
  assert.equal(n2.name, 'Zebra')
  assert.equal(n2.rel_path, 'Zebra 1.md')
  // title column dropped
  const cols = db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name)
  assert.ok(!cols.includes('title'))
  // links migrated: target_raw + lowercased basename
  const link = db.prepare('SELECT * FROM links WHERE source_id=?').get('z1')
  assert.equal(link.target_raw, 'Lion')
  assert.equal(link.target_name, 'lion')
  // FTS rebuilt on (name, body) and consistent with rowids
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'Zebra'").get().c,
    2,
  )
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'stripes'").get().c,
    1,
  )
  db.close()
})

test('migrate is idempotent (second run is a no-op)', () => {
  const db = new Database(':memory:')
  buildV1(db)
  db.prepare('INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run('a', 'Alpha', 'body', 1, 1)
  migrate(db)
  const before = db.prepare('SELECT * FROM notes WHERE id=?').get('a')
  migrate(db) // must not throw, must not change anything
  const after = db.prepare('SELECT * FROM notes WHERE id=?').get('a')
  assert.deepEqual(after, before)
  assert.equal(db.prepare("SELECT value v FROM config WHERE key='schema_version'").get().v, '2')
  db.close()
})
