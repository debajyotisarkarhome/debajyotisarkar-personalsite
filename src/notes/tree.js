// Pure: turn the flat /api/tree shape into a nested structure for the sidebar.
//
// Input:  folders [{ path }], notes [{ id, name, folder, rel_path, updated_at }]
// Output: array of nodes. Folder node:
//           { type:'folder', name, path, children:[...] }
//         Note node: { type:'note', id, name, folder, rel_path, updated_at }
//
// Ordering (deterministic, independent of input order), at every level:
//   1. folders before notes;
//   2. within each group, case-insensitive by name;
//   3. ties: case-sensitive code-unit order, then (notes) by id.
// Empty folders are kept. Ancestors of a folder/note path that are missing
// from `folders` are synthesized. Root notes (folder '') sit at the top level.

const lc = (s) => String(s).toLowerCase()
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

function compareNodes(a, b) {
  if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
  return (
    cmp(lc(a.name), lc(b.name)) ||
    cmp(a.name, b.name) ||
    (a.type === 'note' ? cmp(String(a.id), String(b.id)) : 0)
  )
}

export function buildTree(folders = [], notes = []) {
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
    }
    ;(parent ? parent.children : root).push(node)
  }

  const sortRec = (list) => {
    list.sort(compareNodes)
    for (const n of list) if (n.type === 'folder') sortRec(n.children)
  }
  sortRec(root)
  return root
}
