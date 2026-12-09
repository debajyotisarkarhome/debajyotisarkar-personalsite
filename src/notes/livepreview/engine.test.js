import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rangesIntersect } from './engine.js'

test('overlapping range intersects', () => {
  assert.equal(rangesIntersect([{ from: 5, to: 15 }], 10, 20), true)
})

test('range touching the left boundary intersects (inclusive)', () => {
  assert.equal(rangesIntersect([{ from: 0, to: 10 }], 10, 20), true)
})

test('range touching the right boundary intersects (inclusive)', () => {
  assert.equal(rangesIntersect([{ from: 20, to: 30 }], 10, 20), true)
})

test('disjoint range to the left does not intersect', () => {
  assert.equal(rangesIntersect([{ from: 0, to: 5 }], 10, 20), false)
})

test('disjoint range to the right does not intersect', () => {
  assert.equal(rangesIntersect([{ from: 25, to: 30 }], 10, 20), false)
})

test('empty cursor inside the span intersects', () => {
  assert.equal(rangesIntersect([{ from: 12, to: 12 }], 10, 20), true)
})

test('empty cursor exactly on a boundary intersects (empty cursor on the line)', () => {
  assert.equal(rangesIntersect([{ from: 10, to: 10 }], 10, 20), true)
})

test('no ranges never intersects', () => {
  assert.equal(rangesIntersect([], 10, 20), false)
})

test('one of several ranges intersecting is enough', () => {
  assert.equal(
    rangesIntersect([{ from: 0, to: 2 }, { from: 19, to: 25 }], 10, 20),
    true,
  )
})
