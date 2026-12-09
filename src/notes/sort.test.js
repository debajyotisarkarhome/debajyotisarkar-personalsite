import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SORT_OPTIONS, nodeComparator } from './sort.js'

const folder = (name) => ({ type: 'folder', name })
const note = (name, id, u, c) => ({ type: 'note', name, id, updated_at: u, created_at: c })

test('SORT_OPTIONS lists the six keys in order', () => {
  assert.deepEqual(SORT_OPTIONS.map((o) => o.key),
    ['name-asc', 'name-desc', 'modified-desc', 'modified-asc', 'created-desc', 'created-asc'])
})

test('name-asc: folders before notes, case-insensitive', () => {
  const xs = [note('zeta', 'n1'), folder('Beta'), note('Alpha', 'n2'), folder('alpha')]
  xs.sort(nodeComparator('name-asc'))
  assert.deepEqual(xs.map((n) => n.name), ['alpha', 'Beta', 'Alpha', 'zeta'])
})

test('name-desc reverses within each group, folders still first', () => {
  const xs = [note('a', 'n1'), note('b', 'n2'), folder('x'), folder('y')]
  xs.sort(nodeComparator('name-desc'))
  assert.deepEqual(xs.map((n) => n.name), ['y', 'x', 'b', 'a'])
})

test('modified-desc orders notes by updated_at, folders by name', () => {
  const xs = [note('old', 'n1', 10, 1), folder('B'), note('new', 'n2', 20, 2), folder('A')]
  xs.sort(nodeComparator('modified-desc'))
  assert.deepEqual(xs.map((n) => n.name), ['A', 'B', 'new', 'old'])
})

test('created-asc orders notes by created_at ascending', () => {
  const xs = [note('second', 'n1', 99, 20), note('first', 'n2', 1, 10)]
  xs.sort(nodeComparator('created-asc'))
  assert.deepEqual(xs.map((n) => n.name), ['first', 'second'])
})

test('missing timestamp treated as 0, ties stable by name then id', () => {
  const xs = [note('b', 'n2'), note('a', 'n1'), note('a', 'n0')]
  xs.sort(nodeComparator('modified-desc'))
  assert.deepEqual(xs.map((n) => n.id), ['n0', 'n1', 'n2'])
})
