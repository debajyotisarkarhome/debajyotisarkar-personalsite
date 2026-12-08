// Client mirror of server/src/resolve.mjs (accepted cross-runtime duplication).
// Keep behaviour IDENTICAL; resolve.test.js shares its cases with the server suite.
// Pure link resolver for the notes vault. No DB, no I/O.
// Notes:       { id, name, rel_path, folder, aliases? }
// Attachments: { rel_path, name, folder }
// Tie-break (all resolvers): same folder as fromPath -> shallowest rel_path
// -> lexicographically smallest rel_path.

const lc = (s) => String(s).toLowerCase()
const dirname = (p) => {
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}
const depth = (p) => p.split('/').length - 1

function normalizeTarget(target) {
  let t = String(target ?? '')
  const pipe = t.indexOf('|')
  if (pipe >= 0) t = t.slice(0, pipe)
  const hash = t.indexOf('#')
  if (hash >= 0) t = t.slice(0, hash)
  try { t = decodeURIComponent(t) } catch { /* keep raw */ }
  t = t.trim().replaceAll('\\', '/').replace(/^\/+/, '')
  return lc(t)
}

function pick(cands, fromPath) {
  if (!cands.length) return null
  const from = lc(dirname(String(fromPath ?? '')))
  const sorted = [...cands].sort((a, b) => {
    const as = lc(a.folder ?? dirname(a.rel_path)) === from ? 0 : 1
    const bs = lc(b.folder ?? dirname(b.rel_path)) === from ? 0 : 1
    if (as !== bs) return as - bs
    const d = depth(a.rel_path) - depth(b.rel_path)
    if (d) return d
    return a.rel_path < b.rel_path ? -1 : a.rel_path > b.rel_path ? 1 : 0
  })
  return sorted[0]
}

// forms(rel_path) -> lowercase variants a path-qualified target may equal.
function resolvePathQualified(t, items, forms, fromPath) {
  const exact = items.filter((it) => forms(it.rel_path).includes(t))
  if (exact.length) return pick(exact, fromPath)
  const suffix = items.filter((it) => forms(it.rel_path).some((f) => f.endsWith('/' + t)))
  return pick(suffix, fromPath)
}

export function buildNoteIndex(notes) {
  const byName = new Map()
  const add = (key, note) => {
    const k = lc(key)
    const list = byName.get(k)
    if (!list) byName.set(k, [note])
    else if (!list.includes(note)) list.push(note)
  }
  for (const note of notes) {
    add(note.name, note)
    for (const a of note.aliases ?? []) add(a, note)
  }
  return { notes: [...notes], byName }
}

const noteForms = (rel) => {
  const l = lc(rel)
  return l.endsWith('.md') ? [l, l.slice(0, -3)] : [l, l + '.md']
}

const NOTE_EXT = /\.(md|markdown|excalidraw)$/

export function resolveLink(target, fromPath, index) {
  const t = normalizeTarget(target)
  if (!t) return null
  let hit
  if (t.includes('/') || NOTE_EXT.test(t)) {
    // path-qualified: rel_path with/without extension, else rel_path ending with target
    const tt = t.replace(NOTE_EXT, '')
    hit = resolvePathQualified(tt, index.notes, (r) => [lc(r).replace(NOTE_EXT, '')], fromPath)
  } else {
    hit = pick(index.byName.get(t) ?? [], fromPath)
  }
  return hit ? hit.id : null
}

export function buildAttachmentIndex(attachments) {
  const byName = new Map()
  for (const a of attachments) {
    const k = lc(a.name)
    const list = byName.get(k)
    if (list) list.push(a)
    else byName.set(k, [a])
  }
  return { attachments: [...attachments], byName }
}

const hasExtension = (t) => /\.[^/.]+$/.test(t)

export function resolveAttachment(target, fromPath, attIndex) {
  const t = normalizeTarget(target)
  if (!t) return null
  let hit
  if (t.includes('/') || hasExtension(t)) {
    // names with an extension but no slash are still bare-name matches
    hit = t.includes('/')
      ? resolvePathQualified(t, attIndex.attachments, (r) => [lc(r)], fromPath)
      : pick(attIndex.byName.get(t) ?? [], fromPath)
  } else {
    hit = pick(attIndex.byName.get(t) ?? [], fromPath)
  }
  return hit ? hit.rel_path : null
}
