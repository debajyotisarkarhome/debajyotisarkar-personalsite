import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { deleteAttachmentsUnder, readBlob } from './attachments.mjs'
import { emptyScene, isDrawingPath } from './excalidraw.mjs'
import { attachmentDisposition } from './content-disposition.mjs'
import { exportContentDisposition, exportVault } from './export.mjs'
import { importVault } from './import.mjs'
import {
  extractLinkTargets,
  extractTags,
  frontmatterMeta,
  isImageMime,
  makeExcerpt,
  safeStem,
  sanitizeRelPath,
} from './parse.mjs'
import { buildNoteIndex, resolveLink } from './resolve.mjs'

// rel_path for a note in `folder` named `name`. Root folder is ''.
export function relPathFor(folder, name, ext = '.md') {
  return folder ? `${folder}/${name}${ext}` : `${name}${ext}`
}

// A drawing is a note whose rel_path ends .excalidraw; everything else is .md.
const extOf = (rel) => (isDrawingPath(rel) ? '.excalidraw' : '.md')

// Embedded-image scenes exceed Fastify's default 1 MiB; scoped to note writes.
const NOTE_BODY_LIMIT = 32 * 1024 * 1024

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

export function syncLinksTags(db, id, body) {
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
    .map((n) => ({ ...n, aliases: isDrawingPath(n.rel_path) ? [] : frontmatterMeta(n.body).aliases }))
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
  const attachDir = path.join(opts.dataDir ?? '.', 'attachments')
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
      excerpt: isDrawingPath(r.rel_path) ? '' : makeExcerpt(r.body),
    }))
  })

  fastify.get('/api/notes/:id', async (req, reply) => {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id)
    if (!n) return reply.code(404).send({ error: 'not found' })
    return { ...n, backlinks: backlinksFor(db, n.id) }
  })

  fastify.post('/api/notes', { bodyLimit: NOTE_BODY_LIMIT }, async (req, reply) => {
    // name is a leaf filename, never a path: safeStem strips separators/traversal.
    const name = safeStem(req.body?.name)
    const folder = cleanFolder(req.body?.folder)
    const isDrawing = req.body?.kind === 'drawing'
    const rel_path = uniqueRelPath(
      db,
      relPathFor(folder, name, isDrawing ? '.excalidraw' : '.md'),
    )
    const body = isDrawing ? emptyScene() : ''
    ensureFolder(db, folder)
    const now = Date.now()
    const id = randomUUID()
    db.prepare(
      'INSERT INTO notes (id, name, folder, rel_path, body, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, name, folder, rel_path, body, now, now)
    reply.code(201)
    return {
      id,
      name,
      folder,
      rel_path,
      body,
      frontmatter: null,
      created_at: now,
      updated_at: now,
      backlinks: [],
    }
  })

  fastify.put('/api/notes/:id', { bodyLimit: NOTE_BODY_LIMIT }, async (req, reply) => {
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
      rel_path = uniqueRelPath(db, relPathFor(folder, name, extOf(n.rel_path)))
      ensureFolder(db, folder)
    }

    const now = Date.now()
    db.prepare(
      'UPDATE notes SET name = ?, folder = ?, rel_path = ?, body = ?, updated_at = ? WHERE id = ?',
    ).run(name, folder, rel_path, body, now, n.id)

    if (bodyGiven && !isDrawingPath(rel_path)) syncLinksTags(db, n.id, body)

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
        'SELECT n.id, n.name, n.rel_path, n.body FROM notes_fts f JOIN notes n ON n.rowid = f.rowid ' +
          'WHERE notes_fts MATCH ? ORDER BY rank',
      )
      .all(match)
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      excerpt: isDrawingPath(r.rel_path) ? '' : makeExcerpt(r.body),
    }))
  })

  fastify.get('/api/tags', async () => {
    return db
      .prepare('SELECT DISTINCT tag FROM tags ORDER BY tag COLLATE NOCASE')
      .all()
      .map((r) => r.tag)
  })

  fastify.get('/api/attachments/by-path/*', async (req, reply) => {
    const rel = sanitizeRelPath(String(req.params['*'] ?? ''))
    if (!rel) return reply.code(400).send({ error: 'bad path' })
    const row = db.prepare('SELECT * FROM attachments WHERE rel_path = ?').get(rel)
    if (!row) return reply.code(404).send({ error: 'not found' })
    let buf
    try {
      buf = readBlob(attachDir, row.sha256)
    } catch {
      return reply.code(404).send({ error: 'not found' })
    }
    reply.header('X-Content-Type-Options', 'nosniff')
    if (isImageMime(row.mime) && !/svg/i.test(row.mime)) {
      reply.header('Content-Type', row.mime)
    } else {
      reply.header('Content-Type', row.mime || 'application/octet-stream')
      reply.header('Content-Disposition', attachmentDisposition(row.name))
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox;")
    }
    return reply.send(buf)
  })

  fastify.get('/api/tree', async () => ({
    folders: db.prepare('SELECT path FROM folders ORDER BY path').all(),
    notes: db
      .prepare('SELECT id, name, folder, rel_path, created_at, updated_at FROM notes ORDER BY rel_path')
      .all(),
    attachments: db.prepare('SELECT rel_path, name, folder FROM attachments ORDER BY rel_path').all(),
  }))

  fastify.post('/api/folders', async (req, reply) => {
    const p = cleanFolder(req.body?.path)
    if (!p) return reply.code(400).send({ error: 'invalid path' })
    ensureFolder(db, p)
    reply.code(201)
    const parts = p.split('/')
    return { path: p, created: parts.map((_, i) => parts.slice(0, i + 1).join('/')) }
  })

  fastify.put('/api/folders', async (req, reply) => {
    const from = cleanFolder(req.body?.from)
    const to = cleanFolder(req.body?.to)
    if (!from || !to) return reply.code(400).send({ error: 'invalid path' })
    if (from === to) return { ok: true, from, to }
    if (to.startsWith(from + '/')) {
      return reply.code(400).send({ error: 'cannot move a folder into itself' })
    }
    const pre = from + '/'
    const sel = (t) =>
      db
        .prepare(`SELECT * FROM ${t} WHERE ${t === 'folders' ? 'path' : 'folder'} = ? OR substr(${t === 'folders' ? 'path' : 'folder'}, 1, ?) = ?`)
        .all(from, pre.length, pre)
    const swap = (v) => to + v.slice(from.length)
    try {
      db.exec('BEGIN')
      const folderRows = sel('folders')
      const noteRows = sel('notes')
      const attRows = sel('attachments')
      if (db.prepare('SELECT 1 FROM folders WHERE path = ?').get(to)) {
        throw Object.assign(new Error('target folder exists'), { conflict: true })
      }
      const upF = db.prepare('UPDATE folders SET path = ?, updated_at = ? WHERE id = ?')
      const upN = db.prepare('UPDATE notes SET folder = ?, rel_path = ? WHERE id = ?')
      const upA = db.prepare('UPDATE attachments SET folder = ?, rel_path = ? WHERE id = ?')
      const now = Date.now()
      for (const r of folderRows) upF.run(swap(r.path), now, r.id)
      for (const r of noteRows) {
        const f = swap(r.folder)
        upN.run(f, relPathFor(f, r.name, extOf(r.rel_path)), r.id)
      }
      for (const r of attRows) {
        const f = swap(r.folder)
        upA.run(f, `${f}/${r.name}`, r.id)
      }
      ensureFolder(db, to)
      db.exec('COMMIT')
    } catch (e) {
      try { db.exec('ROLLBACK') } catch { /* not in a transaction */ }
      if (e.conflict || /UNIQUE/i.test(String(e.message))) {
        return reply.code(409).send({ error: 'target already exists' })
      }
      throw e
    }
    return { ok: true, from, to }
  })

  fastify.delete('/api/folders', async (req, reply) => {
    const p = cleanFolder(req.query?.path)
    if (!p) return reply.code(400).send({ error: 'invalid path' })
    const pre = p + '/'
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM notes WHERE folder = ? OR substr(folder, 1, ?) = ?').run(p, pre.length, pre)
      deleteAttachmentsUnder(db, attachDir, p)
      db.prepare('DELETE FROM folders WHERE path = ? OR substr(path, 1, ?) = ?').run(p, pre.length, pre)
      db.exec('COMMIT')
    } catch (e) {
      try { db.exec('ROLLBACK') } catch { /* not in a transaction */ }
      throw e
    }
    return { ok: true }
  })

  // Zip export of a note, folder, or the whole vault (auth via the hook above).
  fastify.get('/api/export', async (req, reply) => {
    const scope = req.query?.scope
    let sel
    if (scope === 'vault') sel = { scope }
    else if (scope === 'folder') {
      const p = cleanFolder(req.query?.folder)
      if (!p) return reply.code(400).send({ error: 'invalid folder' })
      sel = { scope, path: p }
    } else if (scope === 'note') {
      const id = String(req.query?.note ?? '')
      if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(id)) {
        return reply.code(404).send({ error: 'not found' })
      }
      sel = { scope, id }
    } else return reply.code(400).send({ error: 'invalid scope' })
    const buf = exportVault(db, opts.dataDir ?? '.', sel)
    reply.header('Content-Type', 'application/zip')
    reply.header('Content-Disposition', exportContentDisposition(db, sel))
    return reply.send(buf)
  })

  // One-shot Obsidian vault import. The upload is buffered to a temp file under
  // dataDir/tmp, imported in a single transaction, and the temp file removed in
  // a finally. Auth is enforced by the preHandler hook above.
  fastify.post('/api/import', async (req, reply) => {
    const dataDir = opts.dataDir ?? '.'
    const tmpDir = path.join(dataDir, 'tmp')
    fs.mkdirSync(tmpDir, { recursive: true })
    const tmpFile = path.join(tmpDir, `import-${randomUUID()}.zip`)
    let mode = 'merge'
    let gotFile = false
    let truncated = false
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file' && part.fieldname === 'file') {
          await pipeline(part.file, fs.createWriteStream(tmpFile))
          gotFile = true
          if (part.file.truncated) truncated = true
        } else if (part.type === 'field' && part.fieldname === 'mode') {
          mode = String(part.value)
        }
      }
      if (truncated) return reply.code(413).send({ error: 'upload too large' })
      if (!gotFile) return reply.code(400).send({ error: 'no file' })
      if (mode !== 'merge' && mode !== 'replace') mode = 'merge'
      const buf = fs.readFileSync(tmpFile)
      let result
      try {
        result = importVault(db, dataDir, buf, mode)
      } catch (e) {
        if (/cap|too many entries|uncompressed/i.test(String(e.message))) {
          return reply.code(413).send({ error: 'archive too large', detail: String(e.message) })
        }
        throw e
      }
      return result
    } finally {
      try {
        fs.rmSync(tmpFile, { force: true })
      } catch {
        /* already gone */
      }
    }
  })
}
