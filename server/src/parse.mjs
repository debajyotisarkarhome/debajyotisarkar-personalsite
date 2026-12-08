import { load as yamlLoad } from 'js-yaml'

// Pure helpers for pulling structure out of a note body. No DB, no I/O —
// trivially testable, and reused by the write path (links/tags) and the
// list view (excerpts).

function stripCode(s) {
  return s.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ')
}

// Unique `[[Title]]` targets, in first-seen order. `[[A|alias]]` → `A`.
// De-duplicated case-insensitively; original casing of the first hit kept.
export function extractWikilinks(body) {
  const out = []
  const seen = new Set()
  const re = /\[\[([^\]]+)\]\]/g
  let m
  while ((m = re.exec(body))) {
    const title = m[1].split('|')[0].trim()
    const key = title.toLowerCase()
    if (title && !seen.has(key)) {
      seen.add(key)
      out.push(title)
    }
  }
  return out
}

// Unique `#tags` (without the `#`), ignoring anything inside code.
export function extractTags(body) {
  const cleaned = stripCode(body)
  const out = []
  const seen = new Set()
  const re = /(^|\s)#([A-Za-z0-9_/-]+)/g
  let m
  while ((m = re.exec(cleaned))) {
    const tag = m[2]
    const key = tag.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(tag)
    }
  }
  return out
}

// A plain-text preview: strip code, drop heading lines, flatten markdown
// and wikilinks, collapse whitespace, clamp to `n` chars with an ellipsis.
export function makeExcerpt(body, n = 160) {
  let s = stripCode(body)
  s = s
    .split('\n')
    .filter((l) => !/^\s*#{1,6}\s/.test(l))
    .join('\n')
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_, p) => {
    const parts = p.split('|')
    return (parts[1] || parts[0]).trim()
  })
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/[*_~`>#]/g, '')
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length > n) s = s.slice(0, n).trimEnd() + '…'
  return s
}

// ---- Vault helpers -------------------------------------------------------

// Leading `---\n...\n---\n` block only. Body is never mutated beyond the split.
export function splitFrontmatter(body) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(body)
  if (!m) return { frontmatter: null, rest: body }
  return { frontmatter: m[1], rest: body.slice(m[0].length) }
}

// js-yaml safe load; null on empty/invalid/non-object. Never throws.
export function parseFrontmatter(fm) {
  if (typeof fm !== 'string' || !fm.trim()) return null
  try {
    const v = yamlLoad(fm)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

function toStringList(v) {
  if (v == null) return []
  const arr = Array.isArray(v) ? v : [v]
  return arr
    .filter((x) => x != null && typeof x !== 'object')
    .map((x) => String(x).trim())
    .filter(Boolean)
}

export function frontmatterMeta(body) {
  const data = parseFrontmatter(splitFrontmatter(body).frontmatter) || {}
  return { aliases: toStringList(data.aliases), tags: toStringList(data.tags) }
}

// POSIX-only logic regardless of host OS. Returns normalized relative path
// or null if unsafe.
export function sanitizeRelPath(p) {
  if (typeof p !== 'string' || !p) return null
  if (p.includes('\0') || p.includes('\\')) return null
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return null
  const out = []
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') return null
    out.push(seg)
  }
  return out.length ? out.join('/') : null
}

// A note name reduced to a safe leaf filename stem: path separators flattened
// to '-', control chars stripped, traversal/`.`/`..` rejected. Never returns a
// value containing a path separator or a traversal segment. Falls back to
// 'Untitled' when nothing safe remains. Shared by the migration backfill and
// the write routes so a note `name` can never escape its folder.
export function safeStem(name) {
  const flat = String(name ?? '')
    .replace(/[\\/]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f]/g, '')
    .trim()
  return sanitizeRelPath(flat) || 'Untitled'
}

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  md: 'text/markdown',
  txt: 'text/plain',
  pdf: 'application/pdf',
  json: 'application/json',
}

export function mimeFromExt(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name))
  return (m && MIME[m[1].toLowerCase()]) || 'application/octet-stream'
}

export function isImageMime(mime) {
  return typeof mime === 'string' && mime.startsWith('image/')
}

// Wiki `[[t]]` and relative Markdown `[..](t)` / `![..](t)` targets.
// Alias/subpath stripped; absolute URLs, mailto and `#` anchors excluded.
export function extractLinkTargets(body) {
  const cleaned = stripCode(body)
  const out = []
  const seen = new Set()
  const add = (t) => {
    t = t.trim()
    if (!t) return
    const key = t.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(t)
    }
  }
  const re = /\[\[([^\]]+)\]\]|!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  let m
  while ((m = re.exec(cleaned))) {
    if (m[1] !== undefined) {
      add(m[1].split('|')[0].split('#')[0])
    } else {
      let t = m[2].replace(/^<|>$/g, '')
      if (t.startsWith('#') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(t) || t.startsWith('//')) continue
      add(t.split('#')[0].split('?')[0])
    }
  }
  return out
}
