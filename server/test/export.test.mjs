import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { zipSync, unzipSync } from 'fflate'
import { openDb } from '../src/db.mjs'
import { importVault } from '../src/import.mjs'
import { exportVault } from '../src/export.mjs'
import { buildVaultApp } from './helpers-vault.mjs'

const enc = (s) => new TextEncoder().encode(s)
const zipOf = (obj) => Buffer.from(zipSync(obj))
const fresh = () => {
  const db = openDb(':memory:')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-exp-'))
  return { db, dataDir }
}
const names = (buf) => Object.keys(unzipSync(new Uint8Array(buf))).filter((n) => !n.endsWith('/')).sort()

const FM = '---\naliases: [A]\ntags: [x]\n---\n# A\n\n![[img.png]]\n'
const fixture = () => ({
  'Projects/a.md': enc(FM),
  'Projects/Sub/c.md': enc('# C\nno embeds\n'),
  'Projects2/z.md': enc('# Z\n'),
  'Other/b.md': enc('# B\n![[Attachments/img.png]] ![[gone.png]]\n'),
  'Attachments/img.png': new Uint8Array([1, 2, 3, 4]),
  'Attachments/unused.png': new Uint8Array([9, 9]),
  'Projects/own.pdf': new Uint8Array([7, 7, 7]),
})

function seeded() {
  const v = fresh()
  importVault(v.db, v.dataDir, zipOf(fixture()), 'merge')
  return v
}

test('vault round-trip: bodies and attachment shas equal after re-import', () => {
  const a = seeded()
  const out = exportVault(a.db, a.dataDir, { scope: 'vault' })
  const b = fresh()
  importVault(b.db, b.dataDir, out, 'merge')
  const notes = (db) => db.prepare('SELECT rel_path, body FROM notes ORDER BY rel_path').all()
  const atts = (db) => db.prepare('SELECT rel_path, sha256 FROM attachments ORDER BY rel_path').all()
  assert.deepEqual(notes(b.db), notes(a.db))
  assert.deepEqual(atts(b.db), atts(a.db))
  assert.equal(notes(a.db).length, 4)
  assert.equal(atts(a.db).length, 3)
  // frontmatter not doubled
  const files = unzipSync(new Uint8Array(out))
  assert.equal(Buffer.from(files['Projects/a.md']).toString('utf8'), FM)
})

test('folder scope pulls in cross-folder embeds, respects /-boundary prefix', () => {
  const { db, dataDir } = seeded()
  const out = exportVault(db, dataDir, { scope: 'folder', path: 'Projects' })
  assert.deepEqual(names(out), [
    'Attachments/img.png',
    'Projects/Sub/c.md',
    'Projects/a.md',
    'Projects/own.pdf',
  ])
})

test('single note: note + referenced attachments only; dangling embed skipped', () => {
  const { db, dataDir } = seeded()
  const id = db.prepare("SELECT id FROM notes WHERE rel_path='Other/b.md'").get().id
  const out = exportVault(db, dataDir, { scope: 'note', id })
  assert.deepEqual(names(out), ['Attachments/img.png', 'Other/b.md'])
})

test('unknown note id throws', () => {
  const { db, dataDir } = seeded()
  assert.throws(() => exportVault(db, dataDir, { scope: 'note', id: 'nope' }))
})

test('route: Content-Disposition filename per scope, zip content type, auth required', async () => {
  const { app, db, dataDir, call } = await buildVaultApp()
  importVault(db, dataDir, zipOf(fixture()), 'merge')
  const id = db.prepare("SELECT id FROM notes WHERE rel_path='Projects/a.md'").get().id
  const name = db.prepare('SELECT name FROM notes WHERE id=?').get(id).name

  const v = await call('GET', '/api/export?scope=vault')
  assert.equal(v.statusCode, 200)
  assert.match(v.headers['content-type'], /application\/zip/)
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const iso = new Date().toISOString().slice(0, 10)
  const cd = v.headers['content-disposition']
  assert.ok(cd.startsWith(`attachment; filename="vault-${today}.zip"`) || cd.startsWith(`attachment; filename="vault-${iso}.zip"`), cd)

  const f = await call('GET', '/api/export?scope=folder&folder=Projects/Sub')
  assert.ok(f.headers["content-disposition"].startsWith(`attachment; filename="Sub.zip"`))
  assert.deepEqual(names(f.rawPayload), ['Projects/Sub/c.md'])

  const n = await call('GET', `/api/export?scope=note&note=${id}`)
  assert.ok(n.headers["content-disposition"].startsWith(`attachment; filename="${name}.zip"`))

  assert.equal((await call('GET', '/api/export?scope=note&note=nope')).statusCode, 404)
  assert.equal((await call('GET', '/api/export?scope=bogus')).statusCode, 400)
  assert.equal((await call('GET', '/api/export?scope=folder')).statusCode, 400)
  const anon = await app.inject({ method: 'GET', url: '/api/export?scope=vault' })
  assert.equal(anon.statusCode, 401)
})

test('route: non-ASCII note name exports 200 with RFC 5987 filename*', async () => {
  const { db, dataDir, call } = await buildVaultApp()
  importVault(db, dataDir, zipOf({ 'Café ☕ 日本語.md': enc('# hi\n') }), 'merge')
  const row = db.prepare('SELECT id, name FROM notes').get()
  const r = await call('GET', `/api/export?scope=note&note=${row.id}`)
  assert.equal(r.statusCode, 200)
  assert.deepEqual(names(r.rawPayload), [`${row.name}.md`])
  const cd = r.headers['content-disposition']
  assert.match(cd, /^attachment; filename="[\x20-\x7e]+\.zip"; /)
  assert.ok(cd.includes(`filename*=UTF-8''${encodeURIComponent(row.name)}.zip`), cd)
  const f = await call('GET', '/api/export?scope=folder&folder=' + encodeURIComponent('日本語'))
  assert.equal(f.statusCode, 200)
  assert.ok(f.headers['content-disposition'].includes(`filename*=UTF-8''${encodeURIComponent('日本語')}.zip`))
})
