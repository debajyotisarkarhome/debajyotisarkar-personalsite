import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { upsertAttachment, blobPath } from '../src/attachments.mjs'
import { buildVaultApp } from './helpers-vault.mjs'

test('POST /api/folders then GET /api/tree shows empty folder and ancestors', async () => {
  const { app, call } = await buildVaultApp()
  const r = await call('POST', '/api/folders', { path: 'A/B' })
  assert.equal(r.statusCode, 201)
  await call('POST', '/api/notes', { name: 'N', folder: 'A' })
  const tree = (await call('GET', '/api/tree')).json()
  assert.deepEqual(tree.folders.map((f) => f.path).sort(), ['A', 'A/B'])
  assert.equal(tree.notes.length, 1)
  assert.deepEqual(
    Object.keys(tree.notes[0]).sort(),
    ['created_at', 'folder', 'id', 'name', 'rel_path', 'updated_at'],
  )
  assert.equal(typeof tree.notes[0].created_at, 'number')
  await app.close()
})

test('GET /api/tree includes attachments from other folders', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  await call('POST', '/api/notes', { name: 'Welcome', folder: 'Projects' })
  upsertAttachment(db, attachDir, 'Attachments/pixel.png', Buffer.from([1, 2, 3]))
  const tree = (await call('GET', '/api/tree')).json()
  assert.deepEqual(tree.attachments, [
    { rel_path: 'Attachments/pixel.png', name: 'pixel.png', folder: 'Attachments' },
  ])
  await app.close()
})

test('rename cascades folders, notes and attachments', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  await call('POST', '/api/notes', { name: 'N', folder: 'A/B' })
  await call('POST', '/api/notes', { name: 'Top', folder: 'A' })
  await call('POST', '/api/notes', { name: 'Other', folder: 'AB' })
  upsertAttachment(db, attachDir, 'A/B/p.png', Buffer.from([9]))
  const r = await call('PUT', '/api/folders', { from: 'A', to: 'Z' })
  assert.equal(r.statusCode, 200)
  assert.deepEqual(db.prepare('SELECT path FROM folders ORDER BY path').all().map((x) => x.path), ['AB', 'Z', 'Z/B'])
  assert.deepEqual(db.prepare('SELECT rel_path, folder FROM notes ORDER BY rel_path').all(), [
    { rel_path: 'AB/Other.md', folder: 'AB' },
    { rel_path: 'Z/B/N.md', folder: 'Z/B' },
    { rel_path: 'Z/Top.md', folder: 'Z' },
  ])
  const att = db.prepare('SELECT rel_path, folder FROM attachments').all()
  assert.deepEqual(att, [{ rel_path: 'Z/B/p.png', folder: 'Z/B' }])
  await app.close()
})

test('rename collision -> 409 and nothing changes; into itself -> 400', async () => {
  const { app, db, call } = await buildVaultApp()
  await call('POST', '/api/notes', { name: 'N', folder: 'A' })
  await call('POST', '/api/notes', { name: 'N', folder: 'Z' })
  assert.equal((await call('PUT', '/api/folders', { from: 'A', to: 'Z' })).statusCode, 409)
  assert.equal((await call('PUT', '/api/folders', { from: 'A', to: 'A/B' })).statusCode, 400)
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='A/N.md'").get())
  await app.close()
})

test('DELETE folder is recursive and GCs blobs', async () => {
  const { app, db, attachDir, call } = await buildVaultApp()
  await call('POST', '/api/notes', { name: 'N', folder: 'A/B' })
  await call('POST', '/api/notes', { name: 'Keep', folder: 'AB' })
  const { sha256 } = upsertAttachment(db, attachDir, 'A/B/p.png', Buffer.from([7, 7]))
  assert.ok(fs.existsSync(blobPath(attachDir, sha256)))
  const r = await call('DELETE', '/api/folders?path=A')
  assert.equal(r.statusCode, 200)
  assert.equal(db.prepare("SELECT count(*) c FROM notes WHERE folder='A/B'").get().c, 0)
  assert.equal(db.prepare('SELECT count(*) c FROM attachments').get().c, 0)
  assert.deepEqual(db.prepare('SELECT path FROM folders').all().map((x) => x.path), ['AB'])
  assert.equal(db.prepare("SELECT count(*) c FROM notes WHERE folder='AB'").get().c, 1)
  assert.ok(!fs.existsSync(blobPath(attachDir, sha256)))
  await app.close()
})
