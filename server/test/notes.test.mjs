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
  await app.register(notesRoutes, { db })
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

async function makeNote(call, title, body) {
  const created = (await call('POST', '/api/notes', { title })).json()
  if (body != null) await call('PUT', `/api/notes/${created.id}`, { title, body })
  return created.id
}

test('create then get returns the note', async () => {
  const { app, call } = await buildNotesApp()
  const id = await makeNote(call, 'First')
  const got = (await call('GET', `/api/notes/${id}`)).json()
  assert.equal(got.title, 'First')
  await app.close()
})

test('PUT parses links and tags; tag filter finds the note', async () => {
  const { app, db, call } = await buildNotesApp()
  const id = await makeNote(call, 'A', 'see [[Other]] #x')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id=?').get(id).c, 1)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id=?').get(id).c, 1)
  const list = (await call('GET', '/api/notes?tag=x')).json()
  assert.ok(list.some((n) => n.id === id), 'tag filter should include the note')
  await app.close()
})

test('backlinks show notes that link here', async () => {
  const { app, call } = await buildNotesApp()
  const otherId = await makeNote(call, 'Other', 'root note')
  await makeNote(call, 'A', 'see [[Other]]')
  const other = (await call('GET', `/api/notes/${otherId}`)).json()
  assert.ok(other.backlinks.some((b) => b.title === 'A'), 'A should backlink Other')
  await app.close()
})

test('resolveTitle matches case-insensitively', async () => {
  const { app, db, call } = await buildNotesApp()
  const id = await makeNote(call, 'Other', 'x')
  assert.equal(resolveTitle(db, 'other'), id)
  await app.close()
})

test('delete removes the note cleanly and leaves backlinkers dangling', async () => {
  const { app, db, call } = await buildNotesApp()
  const otherId = await makeNote(call, 'Other', 'zebraqux body #z')
  const aId = await makeNote(call, 'A', 'see [[Other]]')

  await call('DELETE', `/api/notes/${otherId}`)

  // Other's own rows gone (zebraqux is unique to Other's body)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags WHERE note_id=?').get(otherId).c, 0)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM links WHERE source_id=?').get(otherId).c, 0)
  assert.equal(
    db.prepare("SELECT COUNT(*) c FROM notes_fts WHERE notes_fts MATCH 'zebraqux'").get().c,
    0,
  )
  // A survives; its wikilink to Other is now unresolved
  assert.ok(db.prepare('SELECT 1 FROM notes WHERE id=?').get(aId))
  assert.equal(resolveTitle(db, 'Other'), null)
  await app.close()
})
