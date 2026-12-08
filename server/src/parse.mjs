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
