import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTree } from './tree.js'

const note = (id, name, folder = '') => ({
  id,
  name,
  folder,
  rel_path: (folder ? folder + '/' : '') + name + '.md',
  updated_at: '2026-01-01',
})

// Compact view of the structure: folders -> "path/", notes -> name.
const shape = (nodes) =>
  nodes.map((n) => (n.type === 'folder' ? { [n.path + '/']: shape(n.children) } : n.name))

test('root notes at top level, no folders', () => {
  const t = buildTree([], [note('1', 'b'), note('2', 'a')])
  assert.deepEqual(shape(t), ['a', 'b'])
  assert.equal(t[0].type, 'note')
  assert.equal(t[0].id, '2')
})

test('notes nest under their folder; folders nest by path', () => {
  const t = buildTree(
    [{ path: 'a' }, { path: 'a/b' }],
    [note('1', 'root'), note('2', 'in-a', 'a'), note('3', 'in-b', 'a/b')],
  )
  assert.deepEqual(shape(t), [{ 'a/': [{ 'a/b/': ['in-b'] }, 'in-a'] }, 'root'])
  assert.equal(t[0].name, 'a')
  assert.equal(t[0].children[0].name, 'b')
})

test('empty folders are present', () => {
  const t = buildTree([{ path: 'empty' }, { path: 'x/y' }], [])
  assert.deepEqual(shape(t), [{ 'empty/': [] }, { 'x/': [{ 'x/y/': [] }] }])
})

test('missing ancestor folders are synthesized', () => {
  const t = buildTree([], [note('1', 'n', 'p/q')])
  assert.deepEqual(shape(t), [{ 'p/': [{ 'p/q/': ['n'] }] }])
})

test('ordering: folders before notes, each case-insensitive by name', () => {
  const t = buildTree(
    [{ path: 'zeta' }, { path: 'Alpha' }, { path: 'beta' }],
    [note('1', 'banana'), note('2', 'Apple'), note('3', 'cherry')],
  )
  assert.deepEqual(shape(t), [
    { 'Alpha/': [] },
    { 'beta/': [] },
    { 'zeta/': [] },
    'Apple',
    'banana',
    'cherry',
  ])
})

test('ordering is deterministic regardless of input order; ties break case-sensitively then by id', () => {
  const notes = [note('3', 'x'), note('1', 'X'), note('2', 'x')]
  const a = buildTree([], notes)
  const b = buildTree([], [...notes].reverse())
  assert.deepEqual(a.map((n) => n.id), ['1', '2', '3'])
  assert.deepEqual(b.map((n) => n.id), ['1', '2', '3'])
})

test('does not mutate inputs', () => {
  const folders = [{ path: 'a' }]
  const notes = [note('1', 'n', 'a')]
  const f = JSON.stringify(folders)
  const n = JSON.stringify(notes)
  buildTree(folders, notes)
  assert.equal(JSON.stringify(folders), f)
  assert.equal(JSON.stringify(notes), n)
})

test('note nodes carry created_at', () => {
  const t = buildTree([], [{ id: 'a', name: 'N', folder: '', rel_path: 'N.md', updated_at: 5, created_at: 3 }])
  assert.equal(t[0].created_at, 3)
})

test('buildTree honors modified-desc (date beats name)', () => {
  const notes = [
    { id: 'a', name: 'alpha', folder: '', rel_path: 'alpha.md', updated_at: 1, created_at: 1 },
    { id: 'b', name: 'zeta', folder: '', rel_path: 'zeta.md', updated_at: 9, created_at: 1 },
  ]
  assert.deepEqual(buildTree([], notes, 'modified-desc').map((n) => n.name), ['zeta', 'alpha'])
})

test('buildTree honors created-desc (date beats name)', () => {
  const notes = [
    { id: 'a', name: 'alpha', folder: '', rel_path: 'alpha.md', updated_at: 5, created_at: 1 },
    { id: 'b', name: 'zeta', folder: '', rel_path: 'zeta.md', updated_at: 5, created_at: 9 },
  ]
  assert.deepEqual(buildTree([], notes, 'created-desc').map((n) => n.name), ['zeta', 'alpha'])
})
