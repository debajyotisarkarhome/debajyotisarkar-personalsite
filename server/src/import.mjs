import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate'
import {
  mimeFromExt,
  parseFrontmatter,
  sanitizeRelPath,
  splitFrontmatter,
} from './parse.mjs'
import {
  drawingStem,
  injectEmbeddedFiles,
  isDrawingPath,
  isExcalidrawMarkdown,
  parseDrawingBlock,
  parseEmbeddedFiles,
  toDrawingRelPath,
} from './excalidraw.mjs'
import { gcIfOrphan, upsertAttachment } from './attachments.mjs'
import { ensureFolder, syncLinksTags } from './notes.mjs'

// Hard caps. A vault import is one transaction; exceeding either aborts the
// whole thing before anything is written. MAX_TOTAL_UNCOMPRESSED counts the
// ACTUAL inflated bytes (summed as we stream), never a header-declared size.
export const MAX_ENTRIES = 50_000
// 256 MiB. Entry data is buffered in memory until the transaction runs, so this
// cap doubles as the peak-memory ceiling — kept well under the ~950 MB box.
export const MAX_TOTAL_UNCOMPRESSED = 256 * 1024 * 1024

// Stream every entry through fflate's chunk-wise inflate, summing real output
// bytes and bailing the moment a cap is crossed. We decompress into memory but
// stop accumulating once aborted, so peak memory is bounded by the cap plus one
// in-flight chunk — we never trust the zip's own size fields. Returns
// [{ name, data: Buffer }] for every entry (dir entries included, data empty).
function readZipEntries(zipBuf, maxEntries, maxTotalUncompressed) {
  const entries = []
  let count = 0
  let total = 0
  let abort = null

  const unzip = new Unzip((file) => {
    if (abort) return
    count += 1
    if (count > maxEntries) {
      abort = new Error(`zip has too many entries (cap ${maxEntries})`)
      return
    }
    const chunks = []
    file.ondata = (err, chunk, final) => {
      if (abort) return
      if (err) {
        abort = err
        return
      }
      if (chunk && chunk.length) {
        total += chunk.length
        if (total > maxTotalUncompressed) {
          abort = new Error(
            `zip uncompressed size cap exceeded (${maxTotalUncompressed} bytes)`,
          )
          return
        }
        chunks.push(Buffer.from(chunk))
      }
      if (final) entries.push({ name: file.name, data: Buffer.concat(chunks) })
    }
    file.start()
  })
  // deflate (method 8) and stored (method 0, e.g. empty dir entries).
  unzip.register(UnzipInflate)
  unzip.register(UnzipPassThrough)
  unzip.push(zipBuf, true)

  if (abort) throw abort
  return entries
}

// An entry/path is skipped when any segment starts with '.' — this covers
// `.obsidian/`, `.trash/` and every dotfile/dotfolder in one rule.
function isDotPath(rel) {
  return rel.split('/').some((seg) => seg.startsWith('.'))
}

function importNote(db, rel, folder, data, result) {
  const body = data.toString('utf8')
  const fname = rel.slice(rel.lastIndexOf('/') + 1)
  const name = fname.replace(/\.(md|markdown)$/i, '')
  // Raw YAML block kept verbatim when it parses; body is always byte-verbatim.
  const { frontmatter: rawFm } = splitFrontmatter(body)
  const frontmatter = rawFm != null && parseFrontmatter(rawFm) != null ? rawFm : null
  const now = Date.now()
  const existing = db.prepare('SELECT id FROM notes WHERE rel_path = ?').get(rel)
  let id
  if (existing) {
    id = existing.id
    db.prepare(
      'UPDATE notes SET name=?, folder=?, body=?, frontmatter=?, updated_at=? WHERE id=?',
    ).run(name, folder, body, frontmatter, now, id)
    result.warnings.push(`overwrote note ${rel}`)
  } else {
    id = randomUUID()
    db.prepare(
      'INSERT INTO notes (id, name, folder, rel_path, body, frontmatter, created_at, updated_at) ' +
        'VALUES (?,?,?,?,?,?,?,?)',
    ).run(id, name, folder, rel, body, frontmatter, now, now)
  }
  // Link/tag extraction is best-effort and must never fail the import.
  try {
    syncLinksTags(db, id, body)
  } catch {
    /* ignore malformed link/tag edge cases */
  }
  result.notes += 1
}

// Store a drawing (scene JSON body) as a notes row. Upsert by rel_path like
// importNote, but no frontmatter and no link/tag extraction.
function importDrawing(db, rel, folder, sceneJson, result) {
  const name = drawingStem(rel)
  const now = Date.now()
  const existing = db.prepare('SELECT id FROM notes WHERE rel_path = ?').get(rel)
  if (existing) {
    db.prepare(
      'UPDATE notes SET name=?, folder=?, body=?, frontmatter=NULL, updated_at=? WHERE id=?',
    ).run(name, folder, sceneJson, now, existing.id)
    result.warnings.push(`overwrote drawing ${rel}`)
  } else {
    db.prepare(
      'INSERT INTO notes (id, name, folder, rel_path, body, frontmatter, created_at, updated_at) ' +
        'VALUES (?,?,?,?,?,NULL,?,?)',
    ).run(randomUUID(), name, folder, rel, sceneJson, now, now)
  }
  result.drawings += 1
}

// Import an attachment; returns the replaced blob's sha (if any) so the caller
// can GC it AFTER the transaction commits.
function importAttachment(db, attachDir, rel, data, result) {
  const { replacedSha } = upsertAttachment(db, attachDir, rel, data)
  result.attachments += 1
  if (replacedSha) result.warnings.push(`overwrote attachment ${rel}`)
  return replacedSha
}

// Delete all notes/attachments/folders rows. Returns the distinct attachment
// shas that existed, so blobs can be GCed after the transaction commits.
function wipeVault(db) {
  const shas = db
    .prepare('SELECT DISTINCT sha256 FROM attachments WHERE sha256 IS NOT NULL')
    .all()
    .map((r) => r.sha256)
  db.prepare('DELETE FROM notes').run() // links/tags cascade; fts via trigger
  db.prepare('DELETE FROM attachments').run()
  db.prepare('DELETE FROM folders').run()
  return shas
}

// Import a `.zip` Obsidian vault into the DB + attachment store.
//   mode 'merge'   — upsert by rel_path; overwrites recorded in `warnings`.
//   mode 'replace' — wipe all rows (and GC their blobs) first, then import.
// The whole DB mutation runs in one SQLite transaction: a mid-import failure or
// a bomb-cap abort leaves zero partial state. Blob GC runs only after commit so
// a rollback never deletes a live blob.
export function importVault(db, dataDir, zipBuf, mode = 'merge', opts = {}) {
  const attachDir = path.join(dataDir, 'attachments')
  const maxEntries = opts.maxEntries ?? MAX_ENTRIES
  const maxTotalUncompressed = opts.maxTotalUncompressed ?? MAX_TOTAL_UNCOMPRESSED

  // Decompress + enforce caps BEFORE opening the transaction: a cap breach
  // throws here and never touches the DB.
  const rawEntries = readZipEntries(zipBuf, maxEntries, maxTotalUncompressed)

  const result = { notes: 0, drawings: 0, attachments: 0, folders: 0, skipped: 0, warnings: [] }
  const orphanCandidates = [] // shas to gcIfOrphan after commit

  const tx = db.transaction(() => {
    if (mode === 'replace') orphanCandidates.push(...wipeVault(db))

    const folderSet = new Set()
    const addFolder = (p) => {
      let acc = ''
      for (const seg of (p || '').split('/')) {
        if (!seg) continue
        acc = acc ? `${acc}/${seg}` : seg
        folderSet.add(acc)
      }
    }

    // Embedded-image lookup: lowercased basename -> bytes. A link may carry a
    // `|alias` or `#anchor` suffix, which is stripped before matching.
    const byBasename = new Map()
    for (const e of rawEntries) {
      const r = sanitizeRelPath(e.name.replace(/\\/g, '/'))
      if (r && !e.name.endsWith('/')) byBasename.set(r.split('/').pop().toLowerCase(), e.data)
    }
    const lookup = (link) => {
      const clean = String(link).split('|')[0].split('#')[0].trim()
      const base = clean.split('/').pop().toLowerCase()
      const data = byBasename.get(base)
      return data ? { data, mime: mimeFromExt(base) } : null
    }

    for (const entry of rawEntries) {
      const normalized = entry.name.replace(/\\/g, '/')
      const isDir = normalized.endsWith('/')
      const rel = sanitizeRelPath(normalized)
      if (!rel) {
        result.skipped += 1 // zip-slip / unsafe path — write NOTHING
        continue
      }
      if (isDotPath(rel)) {
        result.skipped += 1 // .obsidian/, .trash/, any dot segment
        continue
      }
      if (isDir) {
        addFolder(rel)
        continue
      }
      const slash = rel.lastIndexOf('/')
      const folder = slash === -1 ? '' : rel.slice(0, slash)
      addFolder(folder)
      let handled = false
      if (isDrawingPath(rel)) {
        const text = entry.data.toString('utf8')
        try {
          const sc = JSON.parse(text)
          if (sc && typeof sc === 'object' && !Array.isArray(sc) && Array.isArray(sc.elements)) {
            importDrawing(db, rel, folder, text, result)
            handled = true
          }
        } catch {
          /* not scene JSON — fall back to attachment */
        }
        if (!handled) result.warnings.push(`invalid drawing, imported as attachment: ${rel}`)
      } else if (/\.(md|markdown)$/i.test(rel)) {
        const text = entry.data.toString('utf8')
        const fm = parseFrontmatter(splitFrontmatter(text).frontmatter)
        if (isExcalidrawMarkdown(fm)) {
          try {
            const scene = parseDrawingBlock(text)
            if (scene) {
              injectEmbeddedFiles(scene, parseEmbeddedFiles(text), lookup)
              importDrawing(db, toDrawingRelPath(rel), folder, JSON.stringify(scene), result)
              handled = true
            }
          } catch {
            /* never let one bad drawing abort the import */
          }
          if (!handled) result.warnings.push(`undecodable drawing, imported as note: ${rel}`)
        }
        if (!handled) {
          importNote(db, rel, folder, entry.data, result)
          handled = true
        }
      }
      if (!handled) {
        const replaced = importAttachment(db, attachDir, rel, entry.data, result)
        if (replaced) orphanCandidates.push(replaced)
      }
    }

    for (const p of folderSet) ensureFolder(db, p)
    result.folders = folderSet.size
  })

  tx() // commits atomically; throws (and rolls back) on any error

  // Post-commit: collect blobs that lost their last reference. gcIfOrphan is a
  // no-op when a sha is still referenced (e.g. a re-imported identical blob).
  for (const sha of orphanCandidates) gcIfOrphan(db, attachDir, sha)

  return result
}
