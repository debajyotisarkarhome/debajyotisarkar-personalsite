import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildApp } from '../src/app.mjs'

async function app() {
  const a = buildApp({})
  await a.ready()
  return a
}

test('health check is public', async () => {
  const a = await app()
  const r = await a.inject({ method: 'GET', url: '/api/health' })
  assert.equal(r.statusCode, 200)
  await a.close()
})

test('all note endpoints require auth (401 without a cookie)', async () => {
  const a = await app()
  for (const url of ['/api/notes', '/api/search?q=a', '/api/tags']) {
    const r = await a.inject({ method: 'GET', url })
    assert.equal(r.statusCode, 401, `${url} should be 401`)
  }
  await a.close()
})
