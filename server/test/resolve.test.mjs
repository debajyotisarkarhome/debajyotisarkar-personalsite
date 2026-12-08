import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildNoteIndex, resolveLink, buildAttachmentIndex, resolveAttachment } from '../src/resolve.mjs'

const n = (id, rel_path, aliases) => {
  const i = rel_path.lastIndexOf('/')
  const file = rel_path.slice(i + 1)
  return { id, name: file.replace(/\.md$/i, ''), rel_path, folder: i < 0 ? '' : rel_path.slice(0, i), aliases }
}

const notes = [
  n(1, 'Alpha.md'),
  n(2, 'Projects/Plan.md', ['Roadmap']),
  n(3, 'A/Meeting.md'),
  n(4, 'B/Meeting.md'),
  n(5, 'B/Deep/Meeting.md'),
]
const idx = buildNoteIndex(notes)

test('bare unique name resolves', () => {
  assert.equal(resolveLink('Alpha', 'X/x.md', idx), 1)
})
test('bare name is case-insensitive', () => {
  assert.equal(resolveLink('alpha', 'x.md', idx), 1)
})
test('bare miss returns null', () => {
  assert.equal(resolveLink('Nope', 'x.md', idx), null)
})
test('path-qualified with and without .md', () => {
  assert.equal(resolveLink('Projects/Plan', 'x.md', idx), 2)
  assert.equal(resolveLink('Projects/Plan.md', 'x.md', idx), 2)
  assert.equal(resolveLink('B/Meeting', 'A/x.md', idx), 4)
})
test('path-qualified suffix match and leading slash / percent-encoding', () => {
  assert.equal(resolveLink('Deep/Meeting', 'x.md', idx), 5)
  assert.equal(resolveLink('/Projects/Plan', 'x.md', idx), 2)
  assert.equal(resolveLink('Projects/Plan%20x', 'x.md', idx), null)
})
test('path-qualified miss returns null', () => {
  assert.equal(resolveLink('Nope/Plan', 'x.md', idx), null)
})
test('alias hit', () => {
  assert.equal(resolveLink('Roadmap', 'x.md', idx), 2)
  assert.equal(resolveLink('roadmap', 'x.md', idx), 2)
})
test('strips #heading, #^block and |alias', () => {
  assert.equal(resolveLink('Alpha#Heading', 'x.md', idx), 1)
  assert.equal(resolveLink('Alpha#^abc', 'x.md', idx), 1)
  assert.equal(resolveLink('Alpha|shown', 'x.md', idx), 1)
  assert.equal(resolveLink('Projects/Plan#H|shown', 'x.md', idx), 2)
  assert.equal(resolveLink('#only-heading', 'x.md', idx), null)
})
test('ambiguous: same folder wins', () => {
  assert.equal(resolveLink('Meeting', 'A/x.md', idx), 3)
  assert.equal(resolveLink('Meeting', 'B/x.md', idx), 4)
  assert.equal(resolveLink('Meeting', 'B/Deep/x.md', idx), 5)
})
test('ambiguous: shallowest then lexicographic', () => {
  assert.equal(resolveLink('Meeting', 'C/x.md', idx), 3)
  const i2 = buildNoteIndex([n(10, 'Z/M.md'), n(11, 'Y/M.md'), n(12, 'Y/Q/M.md')])
  assert.equal(resolveLink('M', 'C/x.md', i2), 11)
})

test('excalidraw drawing resolves: bare, path-qualified, explicit extension', () => {
  const d = { id: 'd1', name: 'Diagram', rel_path: 'Dir/Diagram.excalidraw', folder: 'Dir' }
  const di = buildNoteIndex([n(1, 'Alpha.md'), n(2, 'Projects/Plan.md'), d])
  assert.equal(resolveLink('Diagram', 'x.md', di), 'd1')
  assert.equal(resolveLink('Dir/Diagram', 'x.md', di), 'd1')
  assert.equal(resolveLink('Dir/Diagram.excalidraw', 'x.md', di), 'd1')
  assert.equal(resolveLink('Projects/Plan.md', 'x.md', di), 2)
})

const atts = [
  { rel_path: 'img/pic.png', name: 'pic.png', folder: 'img' },
  { rel_path: 'A/dup.png', name: 'dup.png', folder: 'A' },
  { rel_path: 'B/dup.png', name: 'dup.png', folder: 'B' },
  { rel_path: 'B/Deep/dup.png', name: 'dup.png', folder: 'B/Deep' },
]
const aidx = buildAttachmentIndex(atts)

test('attachment: unique bare name, case-insensitive', () => {
  assert.equal(resolveAttachment('pic.png', 'x.md', aidx), 'img/pic.png')
  assert.equal(resolveAttachment('PIC.png', 'x.md', aidx), 'img/pic.png')
})
test('attachment: ambiguous tie-break', () => {
  assert.equal(resolveAttachment('dup.png', 'B/x.md', aidx), 'B/dup.png')
  assert.equal(resolveAttachment('dup.png', 'C/x.md', aidx), 'A/dup.png')
  assert.equal(resolveAttachment('dup.png', 'B/Deep/x.md', aidx), 'B/Deep/dup.png')
})
test('attachment: path-qualified and strips |size / #sub', () => {
  assert.equal(resolveAttachment('B/dup.png', 'A/x.md', aidx), 'B/dup.png')
  assert.equal(resolveAttachment('Deep/dup.png', 'A/x.md', aidx), 'B/Deep/dup.png')
  assert.equal(resolveAttachment('/img/pic.png|200', 'x.md', aidx), 'img/pic.png')
  assert.equal(resolveAttachment('pic.png#page=2', 'x.md', aidx), 'img/pic.png')
})
test('attachment: miss returns null', () => {
  assert.equal(resolveAttachment('nope.png', 'x.md', aidx), null)
  assert.equal(resolveAttachment('img/nope.png', 'x.md', aidx), null)
})
