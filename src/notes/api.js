// Thin fetch wrapper for the notes API. Same-origin; the session cookie
// rides along via credentials:'include'. In dev, Vite proxies /api to the
// backend; in prod, nginx does.
const BASE = '/api'

async function req(path, { method = 'GET', body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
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
  getNote: (id) => req(`/notes/${id}`),
  createNote: (title) => req('/notes', { method: 'POST', body: { title } }),
  updateNote: (id, data) => req(`/notes/${id}`, { method: 'PUT', body: data }),
  deleteNote: (id) => req(`/notes/${id}`, { method: 'DELETE' }),
  search: (q) => req(`/search?q=${encodeURIComponent(q)}`),
  tags: () => req('/tags'),
}
