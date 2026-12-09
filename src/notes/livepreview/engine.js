// Pure helpers for the Live Preview engine. Kept DOM-free so they are unit
// testable with `node --test` (no browser / CodeMirror runtime needed).

// True when any selection range (each `{ from, to }`) overlaps the span
// `[from, to]` inclusively. Inclusive so an empty cursor sitting on a
// boundary of the span still counts as intersecting it — this is what drives
// the "reveal raw syntax on the cursor's line" behaviour.
export function rangesIntersect(selRanges, from, to) {
  for (const r of selRanges) {
    if (r.from <= to && r.to >= from) return true
  }
  return false
}

// Split one GFM pipe-table row into trimmed cell strings. A `\|` is a literal
// pipe inside a cell, not a separator; an optional leading/trailing `|` yields
// an empty edge cell which is dropped.
function splitTableRow(line) {
  const cells = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '|') {
      cells.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  cells.push(cur)
  if (cells.length && cells[0].trim() === '') cells.shift()
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop()
  return cells.map((c) => c.trim())
}

// Map one delimiter cell (`---`, `:--`, `--:`, `:-:`) to its alignment, or ''.
function alignOf(cell) {
  const c = cell.trim()
  const left = c.startsWith(':')
  const right = c.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return ''
}

// Parse a GFM pipe table's source text into { header, aligns, rows } for DOM
// rendering. `header` is a string[] of header cells; `rows` is string[][] of
// body rows; `aligns` is a per-column alignment ('left'|'right'|'center'|'').
// Pure (no DOM) so it is unit-testable. Malformed input degrades gracefully.
export function parsePipeTable(source) {
  const lines = String(source ?? '').split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return { header: [], aligns: [], rows: [] }
  const header = splitTableRow(lines[0])
  const aligns = lines.length > 1 ? splitTableRow(lines[1]).map(alignOf) : []
  const rows = lines.slice(2).map(splitTableRow)
  return { header, aligns, rows }
}

// Split a wikilink inner (`Target` or `Target|display`) into its parts. By the
// time a table cell reaches the tokenizer, parsePipeTable has already turned any
// `\|` into a literal `|`, so the first unescaped pipe is always the alias
// separator (matching markdown.js's table-cell wikilink behaviour).
function splitWikilinkInner(inner) {
  const pipe = inner.indexOf('|')
  if (pipe < 0) return { target: inner.trim(), display: '' }
  return { target: inner.slice(0, pipe).trim(), display: inner.slice(pipe + 1).trim() }
}

// Tokenize a single table cell's text into an ordered, FLAT (non-nested) list of
// inline tokens for DOM rendering. This is a deliberately small GFM subset — not
// CommonMark — matching what a table cell realistically holds:
//   { type:'text',  text }
//   { type:'strong', text }   **x** or __x__
//   { type:'em',     text }   *x*  or _x_
//   { type:'strike', text }   ~~x~~
//   { type:'code',   text }   `x` (contents are literal — no nested parsing)
//   { type:'link',     text, url }        [text](url)  (url is scheme-agnostic;
//                                         safeUrl gates it later, at DOM build)
//   { type:'wikilink', target, display }  [[target]] / [[target|display]]
//   { type:'tag',      tag }              #tag
//
// Precedence, tried left-to-right at each position (first match wins):
//   code > wikilink > link > strong(**,__) > em(*,_) > strike(~~) > tag > text.
// Rationale: inline code dominates so its contents never re-parse; `[[` is tried
// before `[` so a wikilink is never mis-read as a `[text](url)` link; the
// two-character emphasis delimiters are tried before the one-character ones.
// Emphasis contents are NOT recursed into (flat by design — a cell rarely nests),
// so `**[[a]]**` yields a strong token whose text is the literal `[[a]]`.
export function tokenizeInline(text) {
  const s = String(text ?? '')
  const tokens = []
  let buf = ''
  const flush = () => {
    if (buf) {
      tokens.push({ type: 'text', text: buf })
      buf = ''
    }
  }
  let i = 0
  while (i < s.length) {
    const rest = s.slice(i)
    let m
    if ((m = /^`([^`]+)`/.exec(rest))) {
      flush()
      tokens.push({ type: 'code', text: m[1] })
    } else if ((m = /^\[\[([^\]\n]+)\]\]/.exec(rest))) {
      flush()
      tokens.push({ type: 'wikilink', ...splitWikilinkInner(m[1]) })
    } else if ((m = /^\[([^\]]*)\]\(([^)]*)\)/.exec(rest))) {
      flush()
      tokens.push({ type: 'link', text: m[1], url: m[2] })
    } else if ((m = /^\*\*([\s\S]+?)\*\*/.exec(rest)) || (m = /^__([\s\S]+?)__/.exec(rest))) {
      flush()
      tokens.push({ type: 'strong', text: m[1] })
    } else if ((m = /^\*([\s\S]+?)\*/.exec(rest)) || (m = /^_([\s\S]+?)_/.exec(rest))) {
      flush()
      tokens.push({ type: 'em', text: m[1] })
    } else if ((m = /^~~([\s\S]+?)~~/.exec(rest))) {
      flush()
      tokens.push({ type: 'strike', text: m[1] })
    } else if (
      s[i] === '#' &&
      (i === 0 || /\s/.test(s[i - 1])) &&
      (m = /^#([A-Za-z0-9_/-]+)/.exec(rest))
    ) {
      flush()
      tokens.push({ type: 'tag', tag: m[1] })
    } else {
      buf += s[i]
      i += 1
      continue
    }
    i += m[0].length
  }
  flush()
  return tokens
}
