import path from 'node:path'
import { zipSync } from 'fflate'
import { readBlob } from './attachments.mjs'
import { extractLinkTargets } from './parse.mjs'
import { buildAttachmentIndex, resolveAttachment } from './resolve.mjs'

// Select rows under `p` using a byte-exact, `/`-boundary prefix (never LIKE).
function underPrefix(db, table, p) {
  const pre = p + '/'
  return db
    .prepare(`SELECT * FROM ${table} WHERE substr(rel_path, 1, ?) = ?`)
    .all(pre.length, pre)
}

// Build a .zip Buffer for sel = {scope:'vault'} | {scope:'folder',path} | {scope:'note',id}.
// Note bodies are written verbatim (body already includes frontmatter).
export function exportVault(db, dataDir, sel) {
  const attachDir = path.join(dataDir, 'attachments')
  let notes
  let extraAtts = []
  if (sel?.scope === 'vault') {
    notes = db.prepare('SELECT * FROM notes').all()
    extraAtts = db.prepare('SELECT * FROM attachments').all()
  } else if (sel?.scope === 'folder') {
    const p = String(sel.path ?? '')
    notes = underPrefix(db, 'notes', p)
    extraAtts = underPrefix(db, 'attachments', p)
  } else if (sel?.scope === 'note') {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(sel.id)
    if (!n) throw new Error('note not found')
    notes = [n]
  } else {
    throw new Error('invalid export scope')
  }

  const allAtts = db.prepare('SELECT * FROM attachments').all()
  const attIndex = buildAttachmentIndex(allAtts)
  const byRel = new Map(allAtts.map((a) => [a.rel_path, a]))

  const chosen = new Map() // rel_path -> attachment row
  for (const a of extraAtts) chosen.set(a.rel_path, a)
  for (const n of notes) {
    for (const t of extractLinkTargets(n.body ?? '')) {
      const rel = resolveAttachment(t, n.rel_path, attIndex)
      if (rel && !chosen.has(rel)) chosen.set(rel, byRel.get(rel))
    }
  }

  const files = {}
  for (const n of notes) files[n.rel_path] = Buffer.from(n.body ?? '', 'utf8')
  for (const [rel, row] of chosen) {
    try {
      files[rel] = readBlob(attachDir, row.sha256)
    } catch {
      // blob missing on disk: skip, don't fail the export
    }
  }
  return Buffer.from(zipSync(files))
}

// Header-safe filename stem: strip control chars, quotes, backslash, slashes.
export function safeHeaderName(s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/[\x00-\x1f\x7f"\\/;]/g, '').trim()
}

function ymd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Unicode stem (header-unsafe chars stripped) + ".zip".
export function exportFilename(db, sel) {
  let stem = ''
  if (sel.scope === 'note') {
    stem = safeHeaderName(db.prepare('SELECT name FROM notes WHERE id = ?').get(sel.id)?.name ?? '')
  } else if (sel.scope === 'folder') {
    stem = safeHeaderName(String(sel.path).split('/').filter(Boolean).pop() ?? '')
  } else {
    return `vault-${ymd()}.zip`
  }
  return `${stem || 'export'}.zip`
}

// Content-Disposition with an ASCII fallback plus RFC 5987 filename* for Unicode.
export function exportContentDisposition(db, sel) {
  const full = exportFilename(db, sel)
  const ascii = full.replace(/[^ -~]/g, '_').replace(/["\\]/g, '')
  const enc = encodeURIComponent(full).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `attachment; filename="${ascii}"; filename*=UTF-8''${enc}`
}
