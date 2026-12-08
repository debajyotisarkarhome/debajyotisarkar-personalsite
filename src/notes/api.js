// Thin fetch wrapper for the notes API. Same-origin; the session cookie
// rides along via credentials:'include'. In dev, Vite proxies /api to the
// backend; in prod, nginx does.
const BASE = '/api'

async function req(path, { method = 'GET', body, formData } = {}) {
  const res = await fetch(BASE + path, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: formData ?? (body ? JSON.stringify(body) : undefined),
  })
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  if (res.status === 204) return null
  const ct = res.headers.get('content-type') || ''
  return ct.includes('application/json') ? res.json() : res.text()
}

export const api = {
  login: (password) => req('/auth/login', { method: 'POST', body: { password } }),
  logout: () => req('/auth/logout', { method: 'POST' }),
  me: () => req('/auth/me'),
  listNotes: (tag) => req('/notes' + (tag ? `?tag=${encodeURIComponent(tag)}` : '')),
  getTree: () => req('/tree'),
  getNote: (id) => req(`/notes/${id}`),
  createNote: ({ name, folder = '', kind }) =>
    req('/notes', { method: 'POST', body: { name, folder, kind } }),
  updateNote: (id, { name, body, folder }) =>
    req(`/notes/${id}`, { method: 'PUT', body: { name, body, folder } }),
  deleteNote: (id) => req(`/notes/${id}`, { method: 'DELETE' }),
  createFolder: (path) => req('/folders', { method: 'POST', body: { path } }),
  renameFolder: (from, to) => req('/folders', { method: 'PUT', body: { from, to } }),
  deleteFolder: (path) => req(`/folders?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  importVault: (file, mode) => {
    const fd = new FormData()
    fd.append('mode', mode) // before the file so the server sees it while streaming
    fd.append('file', file)
    return req('/import', { method: 'POST', formData: fd })
  },
  // Same-origin GET; the auth cookie rides along. Encode each segment, keep '/'.
  attachmentUrl: (relPath) =>
    `${BASE}/attachments/by-path/${String(relPath).split('/').map(encodeURIComponent).join('/')}`,
  // sel: { scope: 'vault' } | { scope: 'folder', folder } | { scope: 'note', note }
  exportUrl: (sel) => {
    let u = `${BASE}/export?scope=${encodeURIComponent(sel.scope)}`
    if (sel.scope === 'folder') u += `&folder=${encodeURIComponent(sel.folder)}`
    else if (sel.scope === 'note') u += `&note=${encodeURIComponent(sel.note)}`
    return u
  },
  search: (q) => req(`/search?q=${encodeURIComponent(q)}`),
  tags: () => req('/tags'),
}
