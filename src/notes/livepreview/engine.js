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
