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

// ---- Excalidraw drawings ----
import LZString from 'lz-string'

const SCENE = { type: 'excalidraw', version: 2, elements: [{ id: 'a', type: 'rectangle' }], appState: {}, files: {} }
function excalidrawMd(scene, { embedded = '', corrupt = false } = {}) {
  let b64 = LZString.compressToBase64(JSON.stringify(scene))
  // Obsidian wraps the base64 across lines (with stray spaces)
  b64 = b64.replace(/(.{40})/g, '$1\n  ')
  if (corrupt) b64 = '!!not valid compressed data!!'
  return (
    '---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n' +
    'Some text\n\n# Excalidraw Data\n\n## Text Elements\n%%\n' +
    `## Embedded Files\n${embedded}\n\n%%\n## Drawing\n\`\`\`compressed-json\n${b64}\n\`\`\`\n%%\n`
  )
}
const rows = (db) => db.prepare('SELECT * FROM notes ORDER BY rel_path').all()

test('excalidraw .md (multiline compressed-json) imports as a .excalidraw drawing', () => {
  const { db, dataDir } = freshVault()
  const res = importVault(db, dataDir, zipOf({ 'sub/My Draw.excalidraw.md': enc(excalidrawMd(SCENE)) }))
  assert.equal(res.drawings, 1)
  assert.equal(res.notes, 0)
  const r = rows(db)
  assert.equal(r.length, 1)
  assert.equal(r[0].rel_path, 'sub/My Draw.excalidraw')
  assert.equal(r[0].name, 'My Draw')
  assert.equal(r[0].folder, 'sub')
  assert.equal(r[0].frontmatter, null)
  assert.equal(JSON.parse(r[0].body).type, 'excalidraw')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tags').get().c, 0)
})

test('excalidraw embedded images are folded into scene.files (alias/anchor stripped)', () => {
  const { db, dataDir } = freshVault()
  const md = excalidrawMd(SCENE, { embedded: 'f1: [[pic.png]]\nf2: [[Pasted Image.PNG|200]]\nf3: [[x.png#anchor]]\nf4: [[gone.png]]' })
  const res = importVault(db, dataDir, zipOf({
    'd.excalidraw.md': enc(md),
    'assets/pic.png': new Uint8Array([1, 2, 3]),
    'assets/pasted image.png': new Uint8Array([4, 5]),
    'x.png': new Uint8Array([6]),
  }))
  assert.equal(res.drawings, 1)
  const scene = JSON.parse(rows(db).find((r) => r.rel_path === 'd.excalidraw').body)
  assert.equal(scene.files.f1.dataURL, 'data:image/png;base64,' + Buffer.from([1, 2, 3]).toString('base64'))
  assert.equal(scene.files.f2.dataURL, 'data:image/png;base64,' + Buffer.from([4, 5]).toString('base64'))
  assert.equal(scene.files.f3.mimeType, 'image/png')
  assert.equal(scene.files.f4, undefined) // absent image: still imports
})

test('native .excalidraw entry is stored unchanged as a drawing', () => {
  const { db, dataDir } = freshVault()
  const raw = JSON.stringify(SCENE, null, 2)
  const res = importVault(db, dataDir, zipOf({ 'n/plain.excalidraw': enc(raw) }))
  assert.equal(res.drawings, 1)
  assert.equal(res.attachments, 0)
  const r = rows(db)[0]
  assert.equal(r.rel_path, 'n/plain.excalidraw')
  assert.equal(r.name, 'plain')
  assert.equal(r.body, raw)
})

test('native .excalidraw with invalid JSON falls back to an attachment', () => {
  const { db, dataDir } = freshVault()
  const res = importVault(db, dataDir, zipOf({ 'bad.excalidraw': enc('not json') }))
  assert.equal(res.drawings, 0)
  assert.equal(res.attachments, 1)
})

test('corrupt Drawing block imports as a plain note with a warning; import succeeds', () => {
  const { db, dataDir } = freshVault()
  const res = importVault(db, dataDir, zipOf({
    'bad.excalidraw.md': enc(excalidrawMd(SCENE, { corrupt: true })),
    'ok.md': enc('# ok\n'),
  }))
  assert.equal(res.drawings, 0)
  assert.equal(res.notes, 2)
  assert.ok(res.warnings.some((w) => w.includes('bad.excalidraw.md')))
  assert.ok(rows(db).some((r) => r.rel_path === 'bad.excalidraw.md'))
})

test('normal .md note is still a note (regression)', () => {
  const { db, dataDir } = freshVault()
  const res = importVault(db, dataDir, zipOf({ 'n.md': enc('---\ntitle: x\n---\nhello #tag\n') }))
  assert.equal(res.notes, 1)
  assert.equal(res.drawings, 0)
  assert.equal(rows(db)[0].rel_path, 'n.md')
})

test('excalidraw .md whose Drawing block is a primitive imports as a note; import survives', () => {
  const { db, dataDir } = freshVault()
  const md = '---\nexcalidraw-plugin: parsed\n---\n## Drawing\n```json\n5\n```\n'
  const res = importVault(db, dataDir, zipOf({ 'p.excalidraw.md': enc(md), 'ok.md': enc('# ok\n') }))
  assert.equal(res.drawings, 0)
  assert.equal(res.notes, 2)
  assert.ok(res.warnings.some((w) => w.includes('p.excalidraw.md')))
  assert.ok(rows(db).some((r) => r.rel_path === 'p.excalidraw.md'))
})

test('native .excalidraw containing a primitive falls back to an attachment', () => {
  const { db, dataDir } = freshVault()
  const res = importVault(db, dataDir, zipOf({ 'five.excalidraw': enc('5'), 'ok.md': enc('# ok\n') }))
  assert.equal(res.drawings, 0)
  assert.equal(res.attachments, 1)
  assert.equal(res.notes, 1)
})
