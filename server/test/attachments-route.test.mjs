import { test } from 'node:test'
import assert from 'node:assert/strict'
import { upsertAttachment } from '../src/attachments.mjs'
import { buildVaultApp } from './helpers-vault.mjs'

test('image served inline with nosniff', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  upsertAttachment(db, attachDir, 'pics/a.png', Buffer.from([1, 2, 3]))
  const r = await call('GET', '/api/attachments/by-path/pics/a.png')
  assert.equal(r.statusCode, 200)
  assert.match(r.headers['content-type'], /^image\/png/)
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  assert.equal(r.headers['content-disposition'], undefined)
  assert.deepEqual([...r.rawPayload], [1, 2, 3])
  await app.close()
})

test('svg is forced to download with sandbox CSP', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  upsertAttachment(db, attachDir, 'x.svg', Buffer.from('<svg onload="alert(1)"/>'))
  const r = await call('GET', '/api/attachments/by-path/x.svg')
  assert.equal(r.statusCode, 200)
  assert.match(r.headers['content-disposition'], /^attachment; filename="x\.svg"/)
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox;")
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  await app.close()
})

test('missing -> 404, traversal -> 400, no cookie -> 401', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  upsertAttachment(db, attachDir, 'a.png', Buffer.from([1]))
  assert.equal((await call('GET', '/api/attachments/by-path/nope.png')).statusCode, 404)
  assert.equal((await call('GET', '/api/attachments/by-path/a%2f..%2f..%2fetc%2fpasswd')).statusCode, 400)
  const r = await app.inject({ method: 'GET', url: '/api/attachments/by-path/a.png' })
  assert.equal(r.statusCode, 401)
  await app.close()
})

test('non-ASCII attachment name downloads with RFC 5987 Content-Disposition', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  upsertAttachment(db, attachDir, 'docs/レポート.pdf', Buffer.from('%PDF-1.4'))
  const r = await call('GET', '/api/attachments/by-path/' + encodeURIComponent('docs/レポート.pdf').replace(/%2F/g, '/'))
  assert.equal(r.statusCode, 200)
  const cd = r.headers['content-disposition']
  assert.match(cd, /^attachment; filename="[\x20-\x7e]*"/)
  assert.ok(cd.includes("filename*=UTF-8''" + encodeURIComponent('レポート.pdf')), cd)
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox;")
  await app.close()
})
