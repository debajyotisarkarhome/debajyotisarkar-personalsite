import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { openDb } from '../src/db.mjs'
import { authPlugin, setPassword } from '../src/auth.mjs'
import { notesRoutes } from '../src/notes.mjs'

async function buildApp() {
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
  async function seed(title, body) {
    const id = (await call('POST', '/api/notes', { title })).json().id
    await call('PUT', `/api/notes/${id}`, { title, body })
    return id
  }
  return { app, call, seed }
}

test('search returns only notes matching the term', async () => {
  const { app, call, seed } = await buildApp()
  await seed('One', 'alpha content here')
  await seed('Two', 'alpha again')
  await seed('Three', 'beta only')
  const hits = (await call('GET', '/api/search?q=alpha')).json()
  assert.equal(hits.length, 2)
  assert.deepEqual(hits.map((h) => h.title).sort(), ['One', 'Two'])
  await app.close()
})

test('blank query returns an empty array', async () => {
  const { app, call, seed } = await buildApp()
  await seed('One', 'alpha')
  const hits = (await call('GET', '/api/search?q=')).json()
  assert.deepEqual(hits, [])
  await app.close()
})

test('tags endpoint lists distinct tags', async () => {
  const { app, call, seed } = await buildApp()
  await seed('One', '#work #idea')
  await seed('Two', '#work')
  const tags = (await call('GET', '/api/tags')).json()
  assert.deepEqual([...tags].sort(), ['idea', 'work'])
  await app.close()
})
