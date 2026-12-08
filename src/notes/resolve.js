// Build a lowercased title -> id index for wikilink resolution from a
// newest-first note list.
export function buildTitleIndex(notes) {
  const map = new Map()
  // First occurrence wins: the list is newest-first, so keeping the first
  // entry for a title mirrors the server's "newest wins" resolution.
  for (const n of notes) {
    const key = n.title.toLowerCase()
    if (!map.has(key)) map.set(key, n.id)
  }
  return map
}
