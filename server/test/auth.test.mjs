import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { openDb } from '../src/db.mjs'
import { authPlugin, setPassword } from '../src/auth.mjs'

async function buildAuthApp() {
  const db = openDb(':memory:')
  await setPassword(db, 'correct horse')
  const app = Fastify()
  await app.register(authPlugin, { db })
  await app.ready()
  return { app, db }
}

function tokenCookie(res) {
  const sc = res.headers['set-cookie']
  return String(Array.isArray(sc) ? sc[0] : sc).split(';')[0]
}

test('login with wrong password returns 401', async () => {
  const { app } = await buildAuthApp()
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'nope' },
  })
  assert.equal(res.statusCode, 401)
  await app.close()
})

test('login with correct password sets a token cookie', async () => {
  const { app } = await buildAuthApp()
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'correct horse' },
  })
  assert.equal(res.statusCode, 200)
  assert.ok(tokenCookie(res).startsWith('token='), 'expected token cookie')
  await app.close()
})

test('me is 401 without a cookie and 200 with one', async () => {
  const { app } = await buildAuthApp()
  const unauth = await app.inject({ method: 'GET', url: '/api/auth/me' })
  assert.equal(unauth.statusCode, 401)

  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { password: 'correct horse' },
  })
  const me = await app.inject({
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: tokenCookie(login) },
  })
  assert.equal(me.statusCode, 200)
  assert.deepEqual(me.json(), { authed: true })
  await app.close()
})

test('logout clears the cookie', async () => {
  const { app } = await buildAuthApp()
  const res = await app.inject({ method: 'POST', url: '/api/auth/logout' })
  assert.equal(res.statusCode, 200)
  const sc = String(res.headers['set-cookie'] || '')
  assert.ok(/token=;|Max-Age=0|Expires=/i.test(sc), `expected cleared cookie: ${sc}`)
  await app.close()
})
