import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb } from '../src/db.mjs'
import {
  sha256, blobPath, writeBlob, readBlob, gcIfOrphan,
  upsertAttachment, deleteAttachmentsUnder,
} from '../src/attachments.mjs'

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'))
  const db = openDb(':memory:')
  return { dir, db, done: () => fs.rmSync(dir, { recursive: true, force: true }) }
}
const countFiles = (dir) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length

test('writeBlob dedupes identical bytes to one file', () => {
  const { dir, done } = setup()
  try {
    const buf = Buffer.from('hello')
    const a = writeBlob(dir, buf)
    const b = writeBlob(dir, Buffer.from('hello'))
    assert.equal(a, b)
    assert.equal(a, sha256(buf))
    assert.equal(blobPath(dir, a), path.join(dir, a.slice(0, 2), a))
    assert.equal(countFiles(dir), 1)
    assert.deepEqual(readBlob(dir, a), buf)
  } finally { done() }
})

test('upsertAttachment creates row and blob', () => {
  const { dir, db, done } = setup()
  try {
    const buf = Buffer.from('png-bytes')
    const r = upsertAttachment(db, dir, 'img/pic.png', buf)
    assert.equal(r.sha256, sha256(buf))
    assert.equal(r.replacedSha, null)
    const row = db.prepare('SELECT * FROM attachments WHERE rel_path=?').get('img/pic.png')
    assert.equal(row.id, r.id)
    assert.equal(row.name, 'pic.png')
    assert.equal(row.folder, 'img')
    assert.equal(row.mime, 'image/png')
    assert.equal(row.size, buf.length)
    assert.ok(fs.existsSync(blobPath(dir, r.sha256)))
  } finally { done() }
})

test('overwrite changes sha; gcIfOrphan removes old blob', () => {
  const { dir, db, done } = setup()
  try {
    const r1 = upsertAttachment(db, dir, 'a.png', Buffer.from('one'))
    const r2 = upsertAttachment(db, dir, 'a.png', Buffer.from('two'))
    assert.equal(r2.id, r1.id)
    assert.equal(r2.replacedSha, r1.sha256)
    assert.notEqual(r2.sha256, r1.sha256)
    gcIfOrphan(db, dir, r2.replacedSha)
    assert.ok(!fs.existsSync(blobPath(dir, r1.sha256)))
    assert.ok(fs.existsSync(blobPath(dir, r2.sha256)))
    gcIfOrphan(db, dir, r1.sha256) // already gone: no throw
    const r3 = upsertAttachment(db, dir, 'a.png', Buffer.from('two'))
    assert.equal(r3.replacedSha, null)
  } finally { done() }
})

test('shared sha survives until last referencing row is deleted', () => {
  const { dir, db, done } = setup()
  try {
    const buf = Buffer.from('shared')
    const a = upsertAttachment(db, dir, 'x/a.bin', buf)
    upsertAttachment(db, dir, 'y/b.bin', buf)
    deleteAttachmentsUnder(db, dir, 'x')
    assert.ok(fs.existsSync(blobPath(dir, a.sha256)))
    assert.equal(db.prepare('SELECT COUNT(*) c FROM attachments').get().c, 1)
    deleteAttachmentsUnder(db, dir, 'y/b.bin')
    assert.ok(!fs.existsSync(blobPath(dir, a.sha256)))
    assert.equal(db.prepare('SELECT COUNT(*) c FROM attachments').get().c, 0)
  } finally { done() }
})

test('deleteAttachmentsUnder does not match sibling prefixes; bad relPath rejected', () => {
  const { dir, db, done } = setup()
  try {
    upsertAttachment(db, dir, 'x/a.bin', Buffer.from('1'))
    upsertAttachment(db, dir, 'xy/a.bin', Buffer.from('2'))
    deleteAttachmentsUnder(db, dir, 'x')
    assert.equal(db.prepare('SELECT rel_path FROM attachments').all().length, 1)
    assert.throws(() => upsertAttachment(db, dir, '../evil', Buffer.from('3')))
  } finally { done() }
})

test('deleteAttachmentsUnder prefix match is case-sensitive', () => {
  const { dir, db, done } = setup()
  try {
    upsertAttachment(db, dir, 'Img/a.png', Buffer.from('A'))
    upsertAttachment(db, dir, 'img/b.png', Buffer.from('B'))
    deleteAttachmentsUnder(db, dir, 'Img')
    const rows = db.prepare('SELECT rel_path FROM attachments').all().map((r) => r.rel_path)
    assert.deepEqual(rows, ['img/b.png'])
  } finally { done() }
})
