import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { mimeFromExt, sanitizeRelPath } from './parse.mjs'

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export function blobPath(dir, sha) {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('invalid sha')
  return path.join(dir, sha.slice(0, 2), sha)
}

export function writeBlob(dir, buf) {
  const sha = sha256(buf)
  const p = blobPath(dir, sha)
  if (!fs.existsSync(p)) {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    const tmp = `${p}.${randomUUID()}.tmp`
    fs.writeFileSync(tmp, buf)
    fs.renameSync(tmp, p)
  }
  return sha
}

export function readBlob(dir, sha) {
  return fs.readFileSync(blobPath(dir, sha))
}

export function gcIfOrphan(db, dir, sha) {
  if (!sha) return
  const ref = db.prepare('SELECT 1 FROM attachments WHERE sha256 = ? LIMIT 1').get(sha)
  if (ref) return
  try { fs.rmSync(blobPath(dir, sha), { force: true }) } catch { /* already gone */ }
}

export function upsertAttachment(db, dir, relPath, buf) {
  const rel = sanitizeRelPath(relPath)
  if (!rel) throw new Error('invalid attachment path')
  const sha = writeBlob(dir, buf)
  const slash = rel.lastIndexOf('/')
  const name = rel.slice(slash + 1)
  const folder = slash === -1 ? '' : rel.slice(0, slash)
  const mime = mimeFromExt(name)
  const now = Date.now()
  const existing = db.prepare('SELECT id, sha256 FROM attachments WHERE rel_path = ?').get(rel)
  if (existing) {
    db.prepare(
      'UPDATE attachments SET name=?, folder=?, mime=?, size=?, sha256=?, updated_at=? WHERE id=?',
    ).run(name, folder, mime, buf.length, sha, now, existing.id)
    return { id: existing.id, sha256: sha, replacedSha: existing.sha256 !== sha ? existing.sha256 : null }
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO attachments (id, rel_path, name, folder, mime, size, sha256, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(id, rel, name, folder, mime, buf.length, sha, now, now)
  return { id, sha256: sha, replacedSha: null }
}

export function deleteAttachmentsUnder(db, dir, prefix) {
  const p = sanitizeRelPath(prefix)
  if (!p) return
  const esc = p.replace(/[\\%_]/g, (c) => '\\' + c)
  const rows = db
    .prepare("SELECT id, sha256 FROM attachments WHERE rel_path = ? OR rel_path LIKE ? ESCAPE '\\'")
    .all(p, esc + '/%')
  const del = db.prepare('DELETE FROM attachments WHERE id = ?')
  for (const r of rows) del.run(r.id)
  for (const sha of new Set(rows.map((r) => r.sha256))) gcIfOrphan(db, dir, sha)
}
