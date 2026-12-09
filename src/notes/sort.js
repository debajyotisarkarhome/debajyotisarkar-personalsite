// Pure sort options and comparator for the notes tree.

export const SORT_OPTIONS = [
  { key: 'name-asc', label: 'Name (A → Z)' },
  { key: 'name-desc', label: 'Name (Z → A)' },
  { key: 'modified-desc', label: 'Modified (new → old)' },
  { key: 'modified-asc', label: 'Modified (old → new)' },
  { key: 'created-desc', label: 'Created (new → old)' },
  { key: 'created-asc', label: 'Created (old → new)' },
]

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// name ascending: case-insensitive, then case-sensitive, then id
function byNameAsc(a, b) {
  const an = a.name ?? ''
  const bn = b.name ?? ''
  return (
    cmp(an.toLowerCase(), bn.toLowerCase()) ||
    cmp(an, bn) ||
    cmp(a.id ?? '', b.id ?? '')
  )
}

export function nodeComparator(key) {
  const [field, dir] = String(key).split('-')
  const sign = dir === 'desc' ? -1 : 1
  const tsField = field === 'modified' ? 'updated_at' : field === 'created' ? 'created_at' : null

  return (a, b) => {
    const af = a.type === 'folder'
    const bf = b.type === 'folder'
    if (af !== bf) return af ? -1 : 1
    if (!tsField) return sign * byNameAsc(a, b)
    if (af) return byNameAsc(a, b)
    const diff = (a[tsField] || 0) - (b[tsField] || 0)
    return sign * diff || byNameAsc(a, b)
  }
}
