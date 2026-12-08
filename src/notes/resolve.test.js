import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTitleIndex } from './resolve.js'

// api.listNotes() returns notes newest-first (updated_at DESC), so the first
// occurrence of a duplicate title is the newest — and it must win, matching
// the server's resolveTitle ("newest wins").
test('newest note wins for duplicate titles', () => {
  const idx = buildTitleIndex([
    { title: 'Project', id: 'new' },
    { title: 'Project', id: 'old' },
  ])
  assert.equal(idx.get('project'), 'new')
})

test('resolution is case-insensitive', () => {
  const idx = buildTitleIndex([{ title: 'Alpha', id: 'a1' }])
  assert.equal(idx.get('alpha'), 'a1')
})
