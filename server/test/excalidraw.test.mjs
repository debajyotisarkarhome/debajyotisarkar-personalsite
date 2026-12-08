import { test } from 'node:test'
import assert from 'node:assert/strict'
import LZString from 'lz-string'
import {
  emptyScene, isDrawingPath, drawingStem, toDrawingRelPath,
  isExcalidrawMarkdown, parseDrawingBlock, parseEmbeddedFiles, injectEmbeddedFiles,
} from '../src/excalidraw.mjs'

const scene = { type: 'excalidraw', version: 2, source: 's', elements: [{ type: 'image', fileId: 'abc' }], appState: {}, files: {} }
const md = (block, lang, embedded = '') =>
  `---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n# Excalidraw Data\n## Text Elements\n${embedded ? `## Embedded Files\n${embedded}\n` : ''}%%\n## Drawing\n\`\`\`${lang}\n${block}\n\`\`\`\n%%`

test('emptyScene is valid excalidraw JSON with no elements', () => {
  const s = JSON.parse(emptyScene())
  assert.equal(s.type, 'excalidraw'); assert.deepEqual(s.elements, [])
})
test('isDrawingPath / drawingStem / toDrawingRelPath', () => {
  assert.ok(isDrawingPath('a/b.excalidraw')); assert.ok(!isDrawingPath('a/b.md'))
  assert.equal(drawingStem('Dir/My Note.md'), 'My Note')
  assert.equal(drawingStem('Dir/My.excalidraw.md'), 'My')
  assert.equal(drawingStem('Dir/My.excalidraw'), 'My')
  assert.equal(toDrawingRelPath('Dir/My Note.md'), 'Dir/My Note.excalidraw')
})
test('isExcalidrawMarkdown keys on the frontmatter flag', () => {
  assert.ok(isExcalidrawMarkdown({ 'excalidraw-plugin': 'parsed' }))
  assert.ok(!isExcalidrawMarkdown({ tags: ['x'] })); assert.ok(!isExcalidrawMarkdown(null))
})
test('parseDrawingBlock decompresses compressed-json', () => {
  const body = md(LZString.compressToBase64(JSON.stringify(scene)), 'compressed-json')
  assert.deepEqual(parseDrawingBlock(body), scene)
})
test('parseDrawingBlock reads raw json', () => {
  assert.deepEqual(parseDrawingBlock(md(JSON.stringify(scene), 'json')), scene)
})
test('parseDrawingBlock returns null on a corrupt block', () => {
  assert.equal(parseDrawingBlock(md('@@not-base64@@', 'compressed-json')), null)
})
test('parseEmbeddedFiles reads fileId -> link', () => {
  const body = md(JSON.stringify(scene), 'json', 'abc: [[Pasted Image 1.png]]')
  assert.deepEqual(parseEmbeddedFiles(body), [{ fileId: 'abc', link: 'Pasted Image 1.png' }])
})
test('injectEmbeddedFiles folds a resolved image into scene.files as a dataURL', () => {
  const s = { ...scene, files: {} }
  injectEmbeddedFiles(s, [{ fileId: 'abc', link: 'x.png' }], () => ({ data: Buffer.from('hi'), mime: 'image/png' }))
  assert.equal(s.files.abc.mimeType, 'image/png')
  assert.ok(s.files.abc.dataURL.startsWith('data:image/png;base64,'))
})
test('injectEmbeddedFiles leaves files untouched when lookup misses', () => {
  const s = { ...scene, files: {} }
  injectEmbeddedFiles(s, [{ fileId: 'abc', link: 'missing.png' }], () => null)
  assert.deepEqual(s.files, {})
})
test('parseDrawingBlock returns null for a non-object scene (primitive/array)', () => {
  assert.equal(parseDrawingBlock(md('5', 'json')), null)
  assert.equal(parseDrawingBlock(md('[1]', 'json')), null)
  assert.equal(parseDrawingBlock(md(LZString.compressToBase64('5'), 'compressed-json')), null)
})
