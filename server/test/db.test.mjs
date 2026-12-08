import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/db.mjs'

test('openDb creates all tables', () => {
  const db = openDb(':memory:')
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')")
    .all()
    .map((r) => r.name)
  for (const t of ['config', 'notes', 'links', 'tags', 'notes_fts']) {
    assert.ok(names.includes(t), `missing table ${t}: got ${names.join(',')}`)
  }
  db.close()
})

test('notes_fts stays in sync on insert', () => {
  const db = openDb(':memory:')
  db.prepare(
    'INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run('n1', 'Hello', 'the quick brown fox', 1, 1)
  const hits = db
    .prepare("SELECT rowid FROM notes_fts WHERE notes_fts MATCH 'brown'")
    .all()
  assert.equal(hits.length, 1)
  db.close()
})
