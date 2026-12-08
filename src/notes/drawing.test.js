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
