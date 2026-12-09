import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rangesIntersect, parsePipeTable, tokenizeInline } from './engine.js'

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

// --- parsePipeTable -------------------------------------------------------

test('parsePipeTable reads header, body rows and alignment', () => {
  const { header, aligns, rows } = parsePipeTable('a | b | c\n:--- | :---: | ---:\n1 | 2 | 3\n4 | 5 | 6')
  assert.deepEqual(header, ['a', 'b', 'c'])
  assert.deepEqual(aligns, ['left', 'center', 'right'])
  assert.deepEqual(rows, [['1', '2', '3'], ['4', '5', '6']])
})

test('parsePipeTable tolerates leading/trailing pipes', () => {
  const { header, rows } = parsePipeTable('| a | b |\n| --- | --- |\n| 1 | 2 |')
  assert.deepEqual(header, ['a', 'b'])
  assert.deepEqual(rows, [['1', '2']])
})

test('parsePipeTable treats escaped \\| as a literal pipe, not a separator', () => {
  const { header, rows } = parsePipeTable('x\\|y | z\n--- | ---\na | b')
  assert.deepEqual(header, ['x|y', 'z'])
  assert.deepEqual(rows, [['a', 'b']])
})

test('parsePipeTable has no alignment for plain --- delimiters', () => {
  const { aligns } = parsePipeTable('a | b\n--- | ---\n1 | 2')
  assert.deepEqual(aligns, ['', ''])
})

test('parsePipeTable on empty input yields empty structure', () => {
  assert.deepEqual(parsePipeTable(''), { header: [], aligns: [], rows: [] })
})

// --- tokenizeInline -------------------------------------------------------

test('tokenizeInline passes plain text through as a single text token', () => {
  assert.deepEqual(tokenizeInline('hello world'), [{ type: 'text', text: 'hello world' }])
})

test('tokenizeInline tokenizes **bold** as strong', () => {
  assert.deepEqual(tokenizeInline('**bold**'), [{ type: 'strong', text: 'bold' }])
})

test('tokenizeInline tokenizes __bold__ as strong', () => {
  assert.deepEqual(tokenizeInline('__bold__'), [{ type: 'strong', text: 'bold' }])
})

test('tokenizeInline tokenizes *italic* as em', () => {
  assert.deepEqual(tokenizeInline('*italic*'), [{ type: 'em', text: 'italic' }])
})

test('tokenizeInline tokenizes _italic_ as em', () => {
  assert.deepEqual(tokenizeInline('_italic_'), [{ type: 'em', text: 'italic' }])
})

test('tokenizeInline tokenizes ~~strike~~ as strike', () => {
  assert.deepEqual(tokenizeInline('~~gone~~'), [{ type: 'strike', text: 'gone' }])
})

test('tokenizeInline tokenizes inline code without parsing markdown inside it', () => {
  assert.deepEqual(tokenizeInline('`a **b** [[c]]`'), [{ type: 'code', text: 'a **b** [[c]]' }])
})

test('tokenizeInline tokenizes a standard [text](url) link', () => {
  assert.deepEqual(tokenizeInline('[text](http://x.com)'), [
    { type: 'link', text: 'text', url: 'http://x.com' },
  ])
})

test('tokenizeInline tokenizes a javascript: link as a link (scheme-agnostic)', () => {
  assert.deepEqual(tokenizeInline('[evil](javascript:alert)'), [
    { type: 'link', text: 'evil', url: 'javascript:alert' },
  ])
})

test('tokenizeInline tokenizes a wikilink without a display alias', () => {
  assert.deepEqual(tokenizeInline('[[Note]]'), [
    { type: 'wikilink', target: 'Note', display: '' },
  ])
})

test('tokenizeInline tokenizes a wikilink with a |display alias', () => {
  assert.deepEqual(tokenizeInline('[[path/Note|Shown]]'), [
    { type: 'wikilink', target: 'path/Note', display: 'Shown' },
  ])
})

test('tokenizeInline tokenizes a #tag', () => {
  assert.deepEqual(tokenizeInline('#project'), [{ type: 'tag', tag: 'project' }])
})

test('tokenizeInline requires a boundary before a #tag (no tag mid-word)', () => {
  assert.deepEqual(tokenizeInline('a#b'), [{ type: 'text', text: 'a#b' }])
})

test('tokenizeInline splits a cell mixing several constructs, left to right', () => {
  assert.deepEqual(tokenizeInline('**bold** and [a](http://x) and [[N]]'), [
    { type: 'strong', text: 'bold' },
    { type: 'text', text: ' and ' },
    { type: 'link', text: 'a', url: 'http://x' },
    { type: 'text', text: ' and ' },
    { type: 'wikilink', target: 'N', display: '' },
  ])
})
