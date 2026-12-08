import test from 'node:test'
import assert from 'node:assert/strict'
import { isDrawingPath, sceneFromBody } from './drawing.js'

test('isDrawingPath matches .excalidraw only', () => {
  assert.equal(isDrawingPath('a/b.excalidraw'), true)
  assert.equal(isDrawingPath('a/b.md'), false)
})

test('sceneFromBody empty -> valid empty scene', () => {
  const s = sceneFromBody('')
  assert.equal(s.type, 'excalidraw')
  assert.ok(Array.isArray(s.elements))
})

test('sceneFromBody bad JSON -> safe empty scene', () => {
  const s = sceneFromBody('{bad json')
  assert.equal(s.type, 'excalidraw')
  assert.deepEqual(s.elements, [])
})

test('sceneFromBody valid scene keeps elements', () => {
  const s = sceneFromBody(JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ type: 'rectangle' }], appState: {}, files: {} }))
  assert.equal(s.elements.length, 1)
})

import { mock } from 'node:test'
import { sceneKey, createDrawingSaver } from './drawing.js'

test('isDrawingPath is case-insensitive like the server', () => {
  assert.equal(isDrawingPath('a/B.EXCALIDRAW'), true)
  assert.equal(isDrawingPath('a/b.excalidraw.md'), false)
})

test('sceneKey ignores appState-only changes, reflects element/file changes', () => {
  const e = [{ id: 'a', version: 1 }]
  assert.equal(sceneKey(e, {}), sceneKey([{ id: 'a', version: 1 }], {}))
  assert.notEqual(sceneKey(e, {}), sceneKey([{ id: 'a', version: 2 }], {}))
  assert.notEqual(sceneKey(e, {}), sceneKey(e, { f1: {} }))
})

test('drawing saver commits to its mount-time id even after navigation', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const calls = []
    // "active" id moves to B, but A's saver is bound to A.
    let active = 'A'
    const a = createDrawingSaver({ id: 'A', commit: (id, body) => calls.push([id, body]) })
    a.schedule('k0', () => 'x') // baseline
    a.schedule('k1', () => 'sceneA')
    active = 'B' // user navigates before debounce
    a.flush() // unmount flush
    assert.equal(active, 'B')
    assert.deepEqual(calls, [['A', 'sceneA']])
    mock.timers.tick(2000)
    assert.equal(calls.length, 1) // timer was cleared; nothing hits B
  } finally {
    mock.timers.reset()
  }
})

test('drawing saver: debounced commit, unchanged key skipped, null body never committed', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const calls = []
    const s = createDrawingSaver({ id: 'A', commit: (id, b) => calls.push([id, b]) })
    s.schedule('k0', () => 'b0')
    s.schedule('k0', () => 'viewonly')
    mock.timers.tick(1000)
    assert.equal(calls.length, 0) // pan/zoom: no save
    s.schedule('k1', () => 'b1')
    mock.timers.tick(799)
    assert.equal(calls.length, 0)
    mock.timers.tick(1)
    assert.deepEqual(calls, [['A', 'b1']])
    s.schedule('k1', () => 'again')
    mock.timers.tick(1000)
    assert.equal(calls.length, 1) // same as last committed
    s.schedule('k2', () => null)
    s.flush()
    assert.equal(calls.length, 1) // null body guard
  } finally {
    mock.timers.reset()
  }
})
