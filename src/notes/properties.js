import { load as yamlLoad } from 'js-yaml'
import { splitFrontmatter } from './markdown.js'

function show(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (v !== null && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

// Frontmatter of a note body -> [{ key, values: string[] }] for the read-only
// properties strip. Empty/invalid frontmatter yields []. Never throws.
export function propertyRows(body) {
  const { frontmatter } = splitFrontmatter(body || '')
  if (!frontmatter || !frontmatter.trim()) return []
  let data
  try {
    data = yamlLoad(frontmatter)
  } catch {
    return []
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return []
  const rows = []
  for (const [key, v] of Object.entries(data)) {
    const values = (Array.isArray(v) ? v : [v])
      .filter((x) => x !== null && x !== undefined && x !== '')
      .map(show)
    if (values.length) rows.push({ key, values })
  }
  return rows
}
