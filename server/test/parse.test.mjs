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
