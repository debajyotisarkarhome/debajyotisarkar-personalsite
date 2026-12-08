import { test } from 'node:test'
import assert from 'node:assert/strict'
import { propertyRows } from './properties.js'

test('no frontmatter -> no rows', () => {
  assert.deepEqual(propertyRows('# hi'), [])
  assert.deepEqual(propertyRows(''), [])
  assert.deepEqual(propertyRows(null), [])
})

test('scalars and arrays become rows', () => {
  const rows = propertyRows('---\ntitle: Hello\ntags: [a, b]\ndraft: true\ncount: 3\n---\nbody')
  assert.deepEqual(rows, [
    { key: 'title', values: ['Hello'] },
    { key: 'tags', values: ['a', 'b'] },
    { key: 'draft', values: ['true'] },
    { key: 'count', values: ['3'] },
  ])
})

test('null/empty values are skipped; nested objects stringified', () => {
  const rows = propertyRows('---\nempty:\nlist: []\nobj:\n  a: 1\n---\n')
  assert.deepEqual(rows, [{ key: 'obj', values: ['{"a":1}'] }])
})

test('invalid yaml -> no rows, no throw', () => {
  assert.deepEqual(propertyRows('---\n: : [\n---\n'), [])
})

test('dates render as ISO date', () => {
  assert.deepEqual(propertyRows('---\ncreated: 2024-01-05\n---\n'), [
    { key: 'created', values: ['2024-01-05'] },
  ])
})
