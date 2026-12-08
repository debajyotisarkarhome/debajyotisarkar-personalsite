import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { zipSync } from 'fflate'
import { openDb } from '../src/db.mjs'
import { importVault } from '../src/import.mjs'
import { blobPath } from '../src/attachments.mjs'
import { buildVaultApp } from './helpers-vault.mjs'

const enc = (s) => new TextEncoder().encode(s)
const zipOf = (obj) => Buffer.from(zipSync(obj))

function freshVault() {
  const db = openDb(':memory:')
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-imp-'))
  return { db, dataDir, attachDir: path.join(dataDir, 'attachments') }
}

// multipart/form-data body builder for inject (no form-data dep).
function multipartBody(fields) {
  const boundary = '----t' + Math.random().toString(16).slice(2)
  const parts = []
  for (const f of fields) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"`
    if (f.filename) head += `; filename="${f.filename}"\r\nContent-Type: application/zip`
    head += '\r\n\r\n'
    parts.push(Buffer.from(head, 'utf8'))
    parts.push(Buffer.isBuffer(f.value) ? f.value : Buffer.from(String(f.value), 'utf8'))
    parts.push(Buffer.from('\r\n', 'utf8'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` }
}

test('imports fixture vault: 1 note, 1 attachment, Empty folder, .obsidian skipped, body byte-equal', () => {
  const { db, dataDir } = freshVault()
  const noteBody = '---\naliases: [Note]\ntags: [foo]\n---\n# Note\n\n![[img.png]]\n'
  const zip = zipOf({
    'A/note.md': enc(noteBody),
    'Attachments/img.png': new Uint8Array([1, 2, 3, 4]),
    '.obsidian/app.json': enc('{"theme":"dark"}'),
    'Empty/': new Uint8Array(0),
  })
  const r = importVault(db, dataDir, zip, 'merge')

  assert.equal(r.notes, 1)
  assert.equal(r.attachments, 1)
  assert.ok(r.skipped >= 1, 'dot-entry skipped and counted')

  const note = db.prepare('SELECT * FROM notes').get()
  assert.equal(note.rel_path, 'A/note.md')
  assert.equal(note.folder, 'A')
  assert.equal(note.name, 'note')
  // body stored verbatim / byte-equal to input
  assert.equal(note.body, noteBody)
  assert.ok(Buffer.from(note.body, 'utf8').equals(Buffer.from(noteBody, 'utf8')))
  // frontmatter captured (raw YAML block)
  assert.ok(note.frontmatter && /aliases/.test(note.frontmatter))

  const folders = db.prepare('SELECT path FROM folders ORDER BY path').all().map((f) => f.path)
  assert.deepEqual(folders, ['A', 'Attachments', 'Empty'])
  assert.equal(db.prepare("SELECT count(*) c FROM folders WHERE path LIKE '.obsidian%'").get().c, 0)

  assert.ok(db.prepare("SELECT 1 FROM attachments WHERE rel_path='Attachments/img.png'").get())
  // links+tags synced via syncLinksTags
  const tags = db.prepare('SELECT tag FROM tags').all().map((t) => t.tag)
  assert.ok(tags.includes('foo'))
  const links = db.prepare('SELECT target_raw FROM links').all().map((l) => l.target_raw)
  assert.ok(links.includes('img.png'))
})

test('zip-slip: ../evil.md is skipped and writes nothing outside the vault', () => {
  const { db, dataDir } = freshVault()
  const parent = path.dirname(dataDir)
  const zip = zipOf({ '../evil.md': enc('pwned'), 'ok.md': enc('fine') })
  const r = importVault(db, dataDir, zip, 'merge')

  assert.equal(r.skipped, 1)
  assert.equal(db.prepare('SELECT count(*) c FROM notes').get().c, 1)
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='ok.md'").get())
  assert.ok(!fs.existsSync(path.join(parent, 'evil.md')))
  assert.ok(!fs.existsSync(path.join(dataDir, 'evil.md')))
  assert.ok(!fs.existsSync(path.resolve(dataDir, '..', 'evil.md')))
})

test('other zip-slip vectors (absolute, drive, backslash, NUL) are all skipped', () => {
  const { db, dataDir } = freshVault()
  const zip = zipOf({
    '/etc/passwd.md': enc('a'),
    'C:/win.md': enc('b'),
    '..\\evil.md': enc('c'), // backslash traversal -> normalizes to ../evil.md -> rejected
    'nul\0.md': enc('d'),
    'good.md': enc('ok'),
  })
  const r = importVault(db, dataDir, zip, 'merge')
  assert.equal(r.notes, 1)
  assert.equal(r.skipped, 4)
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='good.md'").get())
})

test('zip-bomb: uncompressed total over cap aborts with no rows created', () => {
  const { db, dataDir } = freshVault()
  // 200 KB of highly compressible data -> tiny zip, big when inflated.
  const big = new Uint8Array(200 * 1024).fill(97)
  const zip = zipOf({ 'A/a.md': enc('x'), 'big.bin': big })
  assert.throws(
    () => importVault(db, dataDir, zip, 'merge', { maxTotalUncompressed: 1024 }),
    /cap|bomb|too large|uncompressed/i,
  )
  assert.equal(db.prepare('SELECT count(*) c FROM notes').get().c, 0)
  assert.equal(db.prepare('SELECT count(*) c FROM attachments').get().c, 0)
  assert.equal(db.prepare('SELECT count(*) c FROM folders').get().c, 0)
})

test('zip-bomb: entry count over cap aborts with no rows created', () => {
  const { db, dataDir } = freshVault()
  const zip = zipOf({ 'a.md': enc('1'), 'b.md': enc('2'), 'c.md': enc('3') })
  assert.throws(() => importVault(db, dataDir, zip, 'merge', { maxEntries: 2 }), /entries|too many/i)
  assert.equal(db.prepare('SELECT count(*) c FROM notes').get().c, 0)
})

test('replace wipes all prior notes and folders, then imports', () => {
  const { db, dataDir } = freshVault()
  importVault(db, dataDir, zipOf({ 'Old/old.md': enc('old') }), 'merge')
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='Old/old.md'").get())

  importVault(db, dataDir, zipOf({ 'New/new.md': enc('new') }), 'replace')
  assert.equal(db.prepare("SELECT count(*) c FROM notes WHERE rel_path='Old/old.md'").get().c, 0)
  assert.equal(db.prepare("SELECT count(*) c FROM folders WHERE path='Old'").get().c, 0)
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='New/new.md'").get())
  assert.ok(db.prepare("SELECT 1 FROM folders WHERE path='New'").get())
})

test('replace GCs orphaned attachment blobs of the wiped vault', () => {
  const { db, dataDir, attachDir } = freshVault()
  importVault(db, dataDir, zipOf({ 'Attachments/old.png': Buffer.from('OLD-DATA') }), 'merge')
  const oldSha = db.prepare('SELECT sha256 FROM attachments').get().sha256
  assert.ok(fs.existsSync(blobPath(attachDir, oldSha)))
  importVault(db, dataDir, zipOf({ 'Attachments/new.png': Buffer.from('NEW-DATA') }), 'replace')
  assert.ok(!fs.existsSync(blobPath(attachDir, oldSha)), 'wiped vault blob GCed')
})

test('merge overwrite of same rel_path GCs the orphaned old blob and warns', () => {
  const { db, dataDir, attachDir } = freshVault()
  importVault(db, dataDir, zipOf({ 'Attachments/img.png': Buffer.from('AAAA') }), 'merge')
  const oldSha = db.prepare("SELECT sha256 FROM attachments WHERE rel_path='Attachments/img.png'").get().sha256
  assert.ok(fs.existsSync(blobPath(attachDir, oldSha)))

  const r = importVault(db, dataDir, zipOf({ 'Attachments/img.png': Buffer.from('BBBBBB') }), 'merge')
  const newSha = db.prepare("SELECT sha256 FROM attachments WHERE rel_path='Attachments/img.png'").get().sha256
  assert.notEqual(newSha, oldSha)
  assert.ok(fs.existsSync(blobPath(attachDir, newSha)))
  assert.ok(!fs.existsSync(blobPath(attachDir, oldSha)), 'old blob collected')
  assert.ok(r.warnings.some((w) => /img\.png/.test(w)), 'overwrite recorded in warnings')
})

test('POST /api/import is auth-gated (401 without cookie)', async () => {
  const { app } = await buildVaultApp()
  const { body, contentType } = multipartBody([
    { name: 'file', filename: 'v.zip', value: zipOf({ 'a.md': enc('x') }) },
  ])
  const r = await app.inject({
    method: 'POST',
    url: '/api/import',
    headers: { 'content-type': contentType },
    payload: body,
  })
  assert.equal(r.statusCode, 401)
  await app.close()
})

test('POST /api/import end-to-end merges a vault through multipart', async () => {
  const { app, db } = await buildVaultApp()
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'pw' } })
  const cookie = String(login.headers['set-cookie']).split(';')[0]
  const { body, contentType } = multipartBody([
    { name: 'mode', value: 'merge' },
    { name: 'file', filename: 'v.zip', value: zipOf({ 'A/note.md': enc('# Hi'), 'Attachments/i.png': new Uint8Array([9]) }) },
  ])
  const r = await app.inject({
    method: 'POST',
    url: '/api/import',
    headers: { cookie, 'content-type': contentType },
    payload: body,
  })
  assert.equal(r.statusCode, 200)
  const out = r.json()
  assert.equal(out.notes, 1)
  assert.equal(out.attachments, 1)
  assert.ok(db.prepare("SELECT 1 FROM notes WHERE rel_path='A/note.md'").get())
  await app.close()
})
