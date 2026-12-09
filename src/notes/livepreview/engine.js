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
