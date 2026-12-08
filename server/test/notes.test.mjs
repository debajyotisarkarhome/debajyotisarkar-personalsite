import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { openDb } from '../src/db.mjs'
import { authPlugin, setPassword } from '../src/auth.mjs'
import { notesRoutes, resolveTitle } from '../src/notes.mjs'

async function buildNotesApp() {
  const db = openDb(':memory:')
  await setPassword(db, 'pw')
  const app = Fastify()
  await app.register(authPlugin, { db })
  await app.register(notesRoutes, { db, dataDir: '.' })
  await app.ready()
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'pw' },
  })
  const cookie = String(login.headers['set-cookie']).split(';')[0]
  const call = (method, url, payload) =>
    app.inject({ method, url, headers: { cookie }, payload })
  return { app, db, call }
}

async function makeNote(call, name, body, folder) {
  const created = (await call('POST', '/api/notes', { name, folder })).json()
  if (body != null) await call('PUT', `/api/notes/${created.id}`, { body })
  return created
}

test('create then get returns the note with name/folder/rel_path', async () => {
  const { app, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'First')
  const got = (await call('GET', `/api/notes/${id}`)).json()
  assert.equal(got.name, 'First')
  assert.equal(got.folder, '')
  assert.equal(got.rel_path, 'First.md')
  await app.close()
})

test('POST into a folder computes a nested rel_path', async () => {
  const { app, db, call } = await buildNotesApp()
  const created = (await call('POST', '/api/notes', { name: 'Spec', folder: 'Projects' })).json()
  assert.equal(created.folder, 'Projects')
  assert.equal(created.rel_path, 'Projects/Spec.md')
  // ensureFolder recorded the folder
  assert.ok(db.prepare("SELECT 1 FROM folders WHERE path='Projects'").get())
  await app.close()
})

// A note name is a leaf filename: it must never contain a path separator or a
// traversal segment, so rel_path can never escape the note's folder.
function assertLeafRelPath(rel, folder = '') {
  const segs = rel.split('/')
  assert.ok(!segs.includes('..') && !segs.includes('.'), `rel_path has traversal: ${rel}`)
  // for root folder the rel_path is a single segment (no nesting)
  if (!folder) assert.ok(!rel.includes('/'), `root note should be a leaf: ${rel}`)
}

test('POST sanitizes a traversing name into a leaf rel_path', async () => {
  const { app, call } = await buildNotesApp()
  const created = (await call('POST', '/api/notes', { name: '../../x' })).json()
  assertLeafRelPath(created.rel_path, created.folder)
  assert.equal(created.folder, '')
  assert.ok(!created.name.includes('/') && !created.name.includes('\\'))
  await app.close()
})

test('POST with a slashed name does not create a nested path (no folder desync)', async () => {
  const { app, call } = await buildNotesApp()
  const created = (await call('POST', '/api/notes', { name: 'a/b' })).json()
  assert.equal(created.folder, '')
  assert.equal(created.rel_path, 'a-b.md')
  assert.ok(!created.rel_path.includes('/'), 'root note must not be nested')
  await app.close()
})

test('rename to a traversing name stays a leaf within the folder', async () => {
  const { app, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'Safe')
  const updated = (await call('PUT', `/api/notes/${id}`, { name: '../evil' })).json()
  assertLeafRelPath(updated.rel_path, updated.folder)
  assert.ok(!updated.name.includes('/') && !updated.name.includes('\\'))
  await app.close()
})

test('PUT parses links and tags; tag filter finds the note', async () => {
  const { app, db, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'A', 'see [[Other]] #x')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id=?').get(id).c, 1)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id=?').get(id).c, 1)
  const link = db.prepare('SELECT * FROM links WHERE source_id=?').get(id)
  assert.equal(link.target_raw, 'Other')
  assert.equal(link.target_name, 'other')
  const list = (await call('GET', '/api/notes?tag=x')).json()
  assert.ok(list.some((n) => n.id === id), 'tag filter should include the note')
  await app.close()
})

test('frontmatter tags union with inline tags', async () => {
  const { app, db, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'FM', '---\ntags: [alpha, beta]\n---\nbody #beta #gamma')
  const tags = db.prepare('SELECT tag FROM tags WHERE note_id=?').all(id).map((r) => r.tag.toLowerCase())
  assert.deepEqual([...tags].sort(), ['alpha', 'beta', 'gamma'])
  await app.close()
})

test('rename via PUT {name} recomputes rel_path', async () => {
  const { app, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'Old')
  const updated = (await call('PUT', `/api/notes/${id}`, { name: 'New' })).json()
  assert.equal(updated.name, 'New')
  assert.equal(updated.rel_path, 'New.md')
  await app.close()
})

test('backlinks resolve by name', async () => {
  const { app, call } = await buildNotesApp()
  const { id: otherId } = await makeNote(call, 'Other', 'root note')
  await makeNote(call, 'A', 'see [[Other]]')
  const other = (await call('GET', `/api/notes/${otherId}`)).json()
  assert.ok(other.backlinks.some((b) => b.name === 'A'), 'A should backlink Other')
  await app.close()
})

test('moving a note to a folder preserves a name-based backlink', async () => {
  const { app, call } = await buildNotesApp()
  const { id: otherId } = await makeNote(call, 'Other', 'root note')
  await makeNote(call, 'A', 'see [[Other]]')
  // move Other into a folder -> rel_path changes, name unchanged
  const moved = (await call('PUT', `/api/notes/${otherId}`, { folder: 'Archive' })).json()
  assert.equal(moved.rel_path, 'Archive/Other.md')
  const other = (await call('GET', `/api/notes/${otherId}`)).json()
  assert.ok(other.backlinks.some((b) => b.name === 'A'), 'backlink survives the move')
  await app.close()
})

test('resolveTitle matches case-insensitively by name', async () => {
  const { app, db, call } = await buildNotesApp()
  const { id } = await makeNote(call, 'Other', 'x')
  assert.equal(resolveTitle(db, 'other'), id)
  await app.close()
})

test('delete removes the note cleanly and leaves backlinkers dangling', async () => {
  const { app, db, call } = await buildNotesApp()
  const { id: otherId } = await makeNote(call, 'Other', 'zebraqux body #z')
  const { id: aId } = await makeNote(call, 'A', 'see [[Other]]')

  await call('DELETE', `/api/notes/${otherId}`)

  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id=?').get(otherId).c, 0)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id=?').get(otherId).c, 0)
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'zebraqux'").get().c,
    0,
  )
  assert.ok(db.prepare('SELECT 1 FROM notes WHERE id=?').get(aId))
  assert.equal(resolveTitle(db, 'Other'), null)
  await app.close()
})

test('POST kind=drawing creates a .excalidraw note with an empty scene body', async () => {
  const { app, call } = await buildNotesApp()
  const res = await call('POST', '/api/notes', { name: 'Sketch', kind: 'drawing' })
  assert.equal(res.statusCode, 201)
  const n = res.json()
  assert.ok(n.rel_path.endsWith('.excalidraw'))
  assert.equal(n.name, 'Sketch')
  assert.equal(JSON.parse(n.body).type, 'excalidraw')
  const got = (await call('GET', `/api/notes/${n.id}`)).json()
  assert.equal(JSON.parse(got.body).type, 'excalidraw')
  await app.close()
})

test('POST without kind still creates a .md note with an empty body', async () => {
  const { app, call } = await buildNotesApp()
  const n = (await call('POST', '/api/notes', { name: 'Plain' })).json()
  assert.ok(n.rel_path.endsWith('.md'))
  assert.equal(n.body, '')
  await app.close()
})

test('moving a .excalidraw note keeps its extension', async () => {
  const { app, call } = await buildNotesApp()
  const n = (await call('POST', '/api/notes', { name: 'Sketch', kind: 'drawing' })).json()
  const moved = (await call('PUT', `/api/notes/${n.id}`, { folder: 'Art' })).json()
  assert.equal(moved.rel_path, 'Art/Sketch.excalidraw')
  const renamed = (await call('PUT', `/api/notes/${n.id}`, { name: 'Doodle' })).json()
  assert.equal(renamed.rel_path, 'Art/Doodle.excalidraw')
  await app.close()
})

test('renaming a folder preserves each note extension', async () => {
  const { app, call } = await buildNotesApp()
  const d = (await call('POST', '/api/notes', { name: 'Sketch', kind: 'drawing', folder: 'A' })).json()
  const m = (await call('POST', '/api/notes', { name: 'Doc', folder: 'A' })).json()
  const r = await call('PUT', '/api/folders', { from: 'A', to: 'Z' })
  assert.equal(r.statusCode, 200)
  assert.equal((await call('GET', `/api/notes/${d.id}`)).json().rel_path, 'Z/Sketch.excalidraw')
  assert.equal((await call('GET', `/api/notes/${m.id}`)).json().rel_path, 'Z/Doc.md')
  await app.close()
})

test('PUT accepts a ~2 MiB body (above the default 1 MiB limit)', async () => {
  const { app, call } = await buildNotesApp()
  const n = (await call('POST', '/api/notes', { name: 'Big', kind: 'drawing' })).json()
  const body = '{"big":"' + 'x'.repeat(2 * 1024 * 1024) + '"}'
  const res = await call('PUT', `/api/notes/${n.id}`, { body })
  assert.equal(res.statusCode, 200)
  const got = (await call('GET', `/api/notes/${n.id}`)).json()
  assert.equal(got.body, body)
  await app.close()
})

test('GET /api/notes gives a drawing an empty excerpt; GET /api/search too', async () => {
  const { app, call } = await buildNotesApp()
  const d = (await call('POST', '/api/notes', { name: 'Sketchy', kind: 'drawing' })).json()
  await call('PUT', `/api/notes/${d.id}`, { body: '{"elements":[],"note":"zebra"}' })
  const list = (await call('GET', '/api/notes')).json()
  assert.equal(list.find((r) => r.id === d.id).excerpt, '')
  const hits = (await call('GET', '/api/search?q=Sketchy')).json()
  assert.equal(hits.find((r) => r.id === d.id).excerpt, '')
  await app.close()
})

test('PUT on a drawing never populates links/tags; a .md note still does', async () => {
  const { app, db, call } = await buildNotesApp()
  const d = (await call('POST', '/api/notes', { name: 'Board', kind: 'drawing' })).json()
  await call('PUT', `/api/notes/${d.id}`, { body: '{"t":"[[Fake]] #notatag"}' })
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id = ?').get(d.id).c, 0)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id = ?').get(d.id).c, 0)
  const m = await makeNote(call, 'Plain', '[[Fake]] #realtag')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id = ?').get(m.id).c, 1)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id = ?').get(m.id).c, 1)
  await app.close()
})

test('backlinks still resolve with a drawing in the vault', async () => {
  const { app, call } = await buildNotesApp()
  const target = await makeNote(call, 'Target')
  await makeNote(call, 'Linker', 'see [[Target]]')
  const d = (await call('POST', '/api/notes', { name: 'Pic', kind: 'drawing' })).json()
  await call('PUT', `/api/notes/${d.id}`, { body: '---\naliases: [Zed]\n---\n{}' })
  const got = (await call('GET', `/api/notes/${target.id}`)).json()
  assert.deepEqual(got.backlinks.map((b) => b.name), ['Linker'])
  await app.close()
})
