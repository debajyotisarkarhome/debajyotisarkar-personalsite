import { randomUUID } from 'node:crypto'
import {
  extractLinkTargets,
  extractTags,
  frontmatterMeta,
  makeExcerpt,
  safeStem,
  sanitizeRelPath,
} from './parse.mjs'
import { buildNoteIndex, resolveLink } from './resolve.mjs'

// rel_path for a note in `folder` named `name`. Root folder is ''.
export function relPathFor(folder, name) {
  return folder ? `${folder}/${name}.md` : `${name}.md`
}

// Insert a folder row for `path` and every ancestor (idempotent).
export function ensureFolder(db, path) {
  if (!path) return
  const now = Date.now()
  const ins = db.prepare(
    'INSERT OR IGNORE INTO folders (path, created_at, updated_at) VALUES (?, ?, ?)',
  )
  let acc = ''
  for (const seg of path.split('/')) {
    if (!seg) continue
    acc = acc ? `${acc}/${seg}` : seg
    ins.run(acc, now, now)
  }
}

function bumpRelPath(base, i) {
  const slash = base.lastIndexOf('/')
  const dir = slash < 0 ? '' : base.slice(0, slash + 1)
  const file = slash < 0 ? base : base.slice(slash + 1)
  const dot = file.lastIndexOf('.')
  const stem = dot < 0 ? file : file.slice(0, dot)
  const ext = dot < 0 ? '' : file.slice(dot)
  return `${dir}${stem} ${i}${ext}`
}

// Resolve a rel_path collision against existing notes with ` 1`, ` 2`, ...
export function uniqueRelPath(db, base) {
  const exists = db.prepare('SELECT 1 FROM notes WHERE rel_path = ?')
  if (!exists.get(base)) return base
  for (let i = 1; ; i++) {
    const cand = bumpRelPath(base, i)
    if (!exists.get(cand)) return cand
  }
}

// Normalize a user-supplied folder into a safe relative path ('' for root).
function cleanFolder(raw) {
  const f = String(raw ?? '').trim()
  return f ? sanitizeRelPath(f) || '' : ''
}

// Lowercased basename without a trailing .md — the resolver's name key.
function targetNameOf(target) {
  let t = String(target ?? '')
    .split('#')[0]
    .split('|')[0]
    .trim()
    .replace(/\\/g, '/')
  t = t.slice(t.lastIndexOf('/') + 1)
  return t.replace(/\.md$/i, '').toLowerCase()
}

// Newest note with this name wins; case-insensitive. Null when none exists.
export function resolveTitle(db, name) {
  const row = db
    .prepare(
      'SELECT id FROM notes WHERE name = ? COLLATE NOCASE ' +
        'ORDER BY updated_at DESC, rowid DESC LIMIT 1',
    )
    .get(name)
  return row ? row.id : null
}

function syncLinksTags(db, id, body) {
  db.prepare('DELETE FROM links WHERE source_id = ?').run(id)
  db.prepare('DELETE FROM tags WHERE note_id = ?').run(id)
  const link = db.prepare(
    'INSERT INTO links (source_id, target_raw, target_name) VALUES (?, ?, ?)',
  )
  for (const t of extractLinkTargets(body)) link.run(id, t, targetNameOf(t))
  const tag = db.prepare('INSERT INTO tags (note_id, tag) VALUES (?, ?)')
  const seen = new Set()
  for (const g of [...extractTags(body), ...frontmatterMeta(body).tags]) {
    const k = g.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    tag.run(id, g)
  }
}

// Turn free text into a safe FTS5 MATCH expression: each word becomes a
// quoted prefix term, AND-ed together. Returns null when nothing is searchable.
function ftsQuery(q) {
  const tokens = q.match(/[\p{L}\p{N}_]+/gu)
  if (!tokens || tokens.length === 0) return null
  return tokens.map((t) => `"${t}"*`).join(' ')
}

// Backlinks of `noteId`: every note whose stored link resolves (by the vault
// resolver, using names + aliases) back to this note.
function backlinksFor(db, noteId) {
  const notes = db
    .prepare('SELECT id, name, folder, rel_path, body, updated_at FROM notes')
    .all()
    .map((n) => ({ ...n, aliases: frontmatterMeta(n.body).aliases }))
  const index = buildNoteIndex(notes)
  const byId = new Map(notes.map((n) => [n.id, n]))
  const links = db.prepare('SELECT source_id, target_raw FROM links').all()
  const out = []
  const seen = new Set()
  for (const l of links) {
    const from = byId.get(l.source_id)
    if (!from || seen.has(l.source_id)) continue
    if (resolveLink(l.target_raw, from.rel_path, index) === noteId) {
      seen.add(l.source_id)
      out.push({ id: from.id, name: from.name, updated_at: from.updated_at })
    }
  }
  out.sort((a, b) => b.updated_at - a.updated_at)
  return out.map((b) => ({ id: b.id, name: b.name }))
}

// Encapsulated (NOT fastify-plugin): the preHandler below guards only the
// routes registered here. requireAuth is inherited from the root instance.
export async function notesRoutes(fastify, opts) {
  const db = opts.db
  // dataDir is threaded through for later tasks (filesystem mirror); unused here.
  void opts.dataDir
  fastify.addHook('preHandler', fastify.requireAuth)

  fastify.get('/api/notes', async (req) => {
    const tag = req.query?.tag
    const rows = tag
      ? db
          .prepare(
            'SELECT n.id, n.name, n.folder, n.rel_path, n.body, n.updated_at FROM notes n ' +
              'JOIN tags t ON t.note_id = n.id WHERE t.tag = ? COLLATE NOCASE ' +
              'ORDER BY n.updated_at DESC',
          )
          .all(tag)
      : db
          .prepare(
            'SELECT id, name, folder, rel_path, body, updated_at FROM notes ' +
              'ORDER BY updated_at DESC',
          )
          .all()
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      folder: r.folder,
      rel_path: r.rel_path,
      updated_at: r.updated_at,
      excerpt: makeExcerpt(r.body),
    }))
  })

  fastify.get('/api/notes/:id', async (req, reply) => {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id)
    if (!n) return reply.code(404).send({ error: 'not found' })
    return { ...n, backlinks: backlinksFor(db, n.id) }
  })

  fastify.post('/api/notes', async (req, reply) => {
    // name is a leaf filename, never a path: safeStem strips separators/traversal.
    const name = safeStem(req.body?.name)
    const folder = cleanFolder(req.body?.folder)
    const rel_path = uniqueRelPath(db, relPathFor(folder, name))
    ensureFolder(db, folder)
    const now = Date.now()
    const id = randomUUID()
    db.prepare(
      'INSERT INTO notes (id, name, folder, rel_path, body, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, name, folder, rel_path, '', now, now)
    reply.code(201)
    return {
      id,
      name,
      folder,
      rel_path,
      body: '',
      frontmatter: null,
      created_at: now,
      updated_at: now,
      backlinks: [],
    }
  })

  fastify.put('/api/notes/:id', async (req, reply) => {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id)
    if (!n) return reply.code(404).send({ error: 'not found' })

    // A blank name means "no change"; a non-blank one is sanitized to a leaf.
    const name =
      req.body?.name != null && String(req.body.name).trim()
        ? safeStem(req.body.name)
        : n.name
    const folder = req.body?.folder != null ? cleanFolder(req.body.folder) : n.folder
    const bodyGiven = req.body?.body != null
    const body = bodyGiven ? String(req.body.body) : n.body

    let rel_path = n.rel_path
    if (name !== n.name || folder !== n.folder) {
      rel_path = uniqueRelPath(db, relPathFor(folder, name))
      ensureFolder(db, folder)
    }

    const now = Date.now()
    db.prepare(
      'UPDATE notes SET name = ?, folder = ?, rel_path = ?, body = ?, updated_at = ? WHERE id = ?',
    ).run(name, folder, rel_path, body, now, n.id)

    if (bodyGiven) syncLinksTags(db, n.id, body)

    const updated = db.prepare('SELECT * FROM notes WHERE id = ?').get(n.id)
    return { ...updated, backlinks: backlinksFor(db, updated.id) }
  })

  fastify.delete('/api/notes/:id', async (req) => {
    // links/tags cascade via FK ON DELETE CASCADE; fts row via AFTER DELETE trigger.
    const info = db.prepare('DELETE FROM notes WHERE id = ?').run(req.params.id)
    return { ok: true, deleted: info.changes }
  })

  fastify.get('/api/search', async (req) => {
    const match = ftsQuery(String(req.query?.q ?? '').trim())
    if (!match) return []
    const rows = db
      .prepare(
        'SELECT n.id, n.name, n.body FROM notes_fts f JOIN notes n ON n.rowid = f.rowid ' +
          'WHERE notes_fts MATCH ? ORDER BY rank',
      )
      .all(match)
    return rows.map((r) => ({ id: r.id, name: r.name, excerpt: makeExcerpt(r.body) }))
  })

  fastify.get('/api/tags', async () => {
    return db
      .prepare('SELECT DISTINCT tag FROM tags ORDER BY tag COLLATE NOCASE')
      .all()
      .map((r) => r.tag)
  })
}
