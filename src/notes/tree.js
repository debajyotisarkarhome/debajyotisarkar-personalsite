import { nodeComparator } from './sort.js'

// Pure: turn the flat /api/tree shape into a nested structure for the sidebar.
//
// Input:  folders [{ path }], notes [{ id, name, folder, rel_path, updated_at, created_at }]
// Output: array of nodes. Folder node:
//           { type:'folder', name, path, children:[...] }
//         Note node: { type:'note', id, name, folder, rel_path, updated_at, created_at }
//
// Ordering (deterministic, independent of input order), at every level, is
// given by nodeComparator(sortKey) from ./sort.js (default 'name-asc': folders
// before notes, case-insensitive by name, ties by case-sensitive name then id).
// Empty folders are kept. Ancestors of a folder/note path that are missing
// from `folders` are synthesized. Root notes (folder '') sit at the top level.

export function buildTree(folders = [], notes = [], sortKey = 'name-asc') {
  const root = []
  const byPath = new Map() // folder path -> folder node

  const ensureFolder = (path) => {
    if (!path) return null
    const existing = byPath.get(path)
    if (existing) return existing
    const i = path.lastIndexOf('/')
    const parent = ensureFolder(i === -1 ? '' : path.slice(0, i))
    const node = { type: 'folder', name: path.slice(i + 1), path, children: [] }
    byPath.set(path, node)
    ;(parent ? parent.children : root).push(node)
    return node
  }

  for (const f of folders) ensureFolder(f.path)
  for (const n of notes) {
    const parent = ensureFolder(n.folder || '')
    const node = {
      type: 'note',
      id: n.id,
      name: n.name,
      folder: n.folder || '',
      rel_path: n.rel_path,
      updated_at: n.updated_at,
      created_at: n.created_at,
    }
    ;(parent ? parent.children : root).push(node)
  }

  const cmpNodes = nodeComparator(sortKey)
  const sortRec = (list) => {
    list.sort(cmpNodes)
    for (const n of list) if (n.type === 'folder') sortRec(n.children)
  }
  sortRec(root)
  return root
}
