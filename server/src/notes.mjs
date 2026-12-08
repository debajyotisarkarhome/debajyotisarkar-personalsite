import { randomUUID } from 'node:crypto'
import { extractWikilinks, extractTags, makeExcerpt } from './parse.mjs'

// Newest note with this title wins; case-insensitive. Null when none exists.
export function resolveTitle(db, title) {
  const row = db
    .prepare(
      'SELECT id FROM notes WHERE title = ? COLLATE NOCASE ' +
        'ORDER BY updated_at DESC, rowid DESC LIMIT 1',
    )
    .get(title)
  return row ? row.id : null
}

function syncLinksTags(db, id, body) {
  db.prepare('DELETE FROM links WHERE source_id = ?').run(id)
  db.prepare('DELETE FROM tags WHERE note_id = ?').run(id)
  const link = db.prepare('INSERT INTO links (source_id, target_title) VALUES (?, ?)')
  for (const t of extractWikilinks(body)) link.run(id, t)
  const tag = db.prepare('INSERT INTO tags (note_id, tag) VALUES (?, ?)')
  for (const g of extractTags(body)) tag.run(id, g)
}

// Turn free text into a safe FTS5 MATCH expression: each word becomes a
// quoted prefix term, AND-ed together. Returns null when nothing is searchable.
function ftsQuery(q) {
  const tokens = q.match(/[\p{L}\p{N}_]+/gu)
  if (!tokens || tokens.length === 0) return null
  return tokens.map((t) => `"${t}"*`).join(' ')
}

function backlinksFor(db, title) {
  return db
    .prepare(
      'SELECT DISTINCT n.id, n.title FROM links l JOIN notes n ON n.id = l.source_id ' +
        'WHERE l.target_title = ? COLLATE NOCASE ORDER BY n.updated_at DESC',
    )
    .all(title)
}

// Encapsulated (NOT fastify-plugin): the preHandler below guards only the
// routes registered here. requireAuth is inherited from the root instance.
export async function notesRoutes(fastify, opts) {
  const db = opts.db
  fastify.addHook('preHandler', fastify.requireAuth)

  fastify.get('/api/notes', async (req) => {
    const tag = req.query?.tag
    const rows = tag
      ? db
          .prepare(
            'SELECT n.id, n.title, n.body, n.updated_at FROM notes n ' +
              'JOIN tags t ON t.note_id = n.id WHERE t.tag = ? COLLATE NOCASE ' +
              'ORDER BY n.updated_at DESC',
          )
          .all(tag)
      : db
          .prepare('SELECT id, title, body, updated_at FROM notes ORDER BY updated_at DESC')
          .all()
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      updated_at: r.updated_at,
      excerpt: makeExcerpt(r.body),
    }))
  })

  fastify.get('/api/notes/:id', async (req, reply) => {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id)
    if (!n) return reply.code(404).send({ error: 'not found' })
    return { ...n, backlinks: backlinksFor(db, n.title) }
  })

  fastify.post('/api/notes', async (req, reply) => {
    const title = String(req.body?.title ?? '').trim() || 'Untitled'
    const now = Date.now()
    const id = randomUUID()
    db.prepare(
      'INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, title, '', now, now)
    reply.code(201)
    return { id, title, body: '', created_at: now, updated_at: now, backlinks: [] }
  })

  fastify.put('/api/notes/:id', async (req, reply) => {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id)
    if (!n) return reply.code(404).send({ error: 'not found' })
    const title = req.body?.title != null ? String(req.body.title).trim() || n.title : n.title
    const body = req.body?.body != null ? String(req.body.body) : n.body
    const now = Date.now()
    db.prepare('UPDATE notes SET title = ?, body = ?, updated_at = ? WHERE id = ?').run(
      title,
      body,
      now,
      n.id,
    )
    syncLinksTags(db, n.id, body)
    const updated = db.prepare('SELECT * FROM notes WHERE id = ?').get(n.id)
    return { ...updated, backlinks: backlinksFor(db, updated.title) }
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
        'SELECT n.id, n.title, n.body FROM notes_fts f JOIN notes n ON n.rowid = f.rowid ' +
          'WHERE notes_fts MATCH ? ORDER BY rank',
      )
      .all(match)
    return rows.map((r) => ({ id: r.id, title: r.title, excerpt: makeExcerpt(r.body) }))
  })

  fastify.get('/api/tags', async () => {
    return db
      .prepare('SELECT DISTINCT tag FROM tags ORDER BY tag COLLATE NOCASE')
      .all()
      .map((r) => r.tag)
  })
}
