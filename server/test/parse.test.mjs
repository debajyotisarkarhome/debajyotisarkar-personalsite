import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractWikilinks, extractTags, makeExcerpt } from '../src/parse.mjs'

test('extractWikilinks returns unique titles, aliases stripped', () => {
  assert.deepEqual(
    extractWikilinks('see [[Alpha]] and [[Beta|b]] and [[Alpha]]'),
    ['Alpha', 'Beta'],
  )
})

test('extractTags ignores tags inside inline code and dedupes', () => {
  assert.deepEqual(extractTags('#foo and `#notag` and #bar'), ['foo', 'bar'])
})

test('makeExcerpt strips markdown, drops headings, and clamps', () => {
  const out = makeExcerpt('# Title\n\nBody **text** [[Link]] here', 20)
  assert.ok(out.startsWith('Body text Link'), `got: ${out}`)
  assert.ok(out.length <= 20, `too long: ${out.length}`)
})

import {
  splitFrontmatter,
  parseFrontmatter,
  frontmatterMeta,
  sanitizeRelPath,
  mimeFromExt,
  isImageMime,
  extractLinkTargets,
} from '../src/parse.mjs'

test('splitFrontmatter splits a leading block and leaves rest untouched', () => {
  const r = splitFrontmatter('---\ntitle: X\n---\nbody\n')
  assert.equal(r.frontmatter, 'title: X')
  assert.equal(r.rest, 'body\n')
})

test('splitFrontmatter returns null frontmatter when absent or not leading', () => {
  assert.deepEqual(splitFrontmatter('hello\n---\na: 1\n---\n'), {
    frontmatter: null,
    rest: 'hello\n---\na: 1\n---\n',
  })
})

test('parseFrontmatter parses YAML and returns null on empty/invalid', () => {
  assert.deepEqual(parseFrontmatter('a: 1'), { a: 1 })
  assert.equal(parseFrontmatter(''), null)
  assert.equal(parseFrontmatter(null), null)
  assert.equal(parseFrontmatter('a: [unclosed'), null)
})

test('frontmatterMeta normalizes scalar and list aliases/tags', () => {
  assert.deepEqual(
    frontmatterMeta('---\naliases: Foo\ntags: [a, b]\n---\nx'),
    { aliases: ['Foo'], tags: ['a', 'b'] },
  )
  assert.deepEqual(frontmatterMeta('no fm'), { aliases: [], tags: [] })
})

test('sanitizeRelPath accepts normal relative paths', () => {
  assert.equal(sanitizeRelPath('a/b.md'), 'a/b.md')
  assert.equal(sanitizeRelPath('./a//b.md'), 'a/b.md')
})

test('sanitizeRelPath rejects unsafe paths', () => {
  const bads = ['../x', '/x', 'C:\\x', 'C:/x', 'a/../../b', 'a/../b', 'a\\b', 'a\0b', '', '.']
  for (const bad of bads) {
    assert.equal(sanitizeRelPath(bad), null, JSON.stringify(bad))
  }
})

test('mimeFromExt maps known extensions with a default', () => {
  assert.equal(mimeFromExt('x.png'), 'image/png')
  assert.equal(mimeFromExt('X.JPG'), 'image/jpeg')
  assert.equal(mimeFromExt('x.bin'), 'application/octet-stream')
  assert.equal(isImageMime('image/png'), true)
  assert.equal(isImageMime('text/plain'), false)
})

test('extractLinkTargets returns wiki + relative md targets, skips absolute', () => {
  const body = 'a [[Note One|x#h]] b [t](sub/n.md#sec) ![i](img/p.png) [w](https://e.com) [m](mailto:a@b) [h](#top) [[Note One]]'
  assert.deepEqual(extractLinkTargets(body), ['Note One', 'sub/n.md', 'img/p.png'])
})
