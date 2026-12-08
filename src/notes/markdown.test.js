import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown } from './markdown.js'

test('escapes raw HTML — no script tag survives', () => {
  const out = renderMarkdown('<script>alert(1)</script>')
  assert.ok(!/<script/i.test(out), out)
})

test('strips javascript: protocol from links', () => {
  const out = renderMarkdown('[a](javascript:alert(1))')
  assert.ok(!/href\s*=\s*["']?\s*javascript:/i.test(out), out)
})

test('resolved wikilink gets the resolved class and data-note-id', () => {
  const out = renderMarkdown('[[Foo]]', { resolve: () => 'note-123' })
  assert.ok(out.includes('wikilink-resolved'), out)
  assert.ok(out.includes('data-note-id="note-123"'), out)
})

test('unresolved wikilink gets the unresolved class', () => {
  const out = renderMarkdown('[[Ghost]]', { resolve: () => null })
  assert.ok(out.includes('wikilink-unresolved'), out)
  assert.ok(out.includes('data-note-title="Ghost"'), out)
})

test('alias renders the alias text but links the title', () => {
  const out = renderMarkdown('[[Real Title|shown]]', { resolve: () => 'id9' })
  assert.ok(out.includes('>shown<'), out)
  assert.ok(out.includes('data-note-title="Real Title"'), out)
})

test('hashtag becomes a tag anchor', () => {
  const out = renderMarkdown('hello #world here')
  assert.ok(out.includes('data-tag="world"'), out)
})
