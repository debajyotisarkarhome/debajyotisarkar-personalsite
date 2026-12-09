import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeUrl, cleanPath, isAbsoluteUrl, hasExt, IMAGE_EXT } from './linksem.js'

// --- safeUrl: the URL-safety gate -----------------------------------------

test('safeUrl allows relative paths and fragments (no scheme)', () => {
  assert.equal(safeUrl('notes/foo.md'), 'notes/foo.md')
  assert.equal(safeUrl('./a/b'), './a/b')
  assert.equal(safeUrl('/abs/path'), '/abs/path')
  assert.equal(safeUrl('#section'), '#section')
  assert.equal(safeUrl('page#frag'), 'page#frag')
  assert.equal(safeUrl(''), '')
})

test('safeUrl allows http, https and mailto', () => {
  assert.equal(safeUrl('http://example.com'), 'http://example.com')
  assert.equal(safeUrl('https://example.com/x?y=1'), 'https://example.com/x?y=1')
  assert.equal(safeUrl('HTTPS://EXAMPLE.COM'), 'HTTPS://EXAMPLE.COM')
  assert.equal(safeUrl('mailto:a@b.com'), 'mailto:a@b.com')
})

test('safeUrl rejects javascript: (incl. case and whitespace smuggling)', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null)
  assert.equal(safeUrl('JavaScript:alert(1)'), null)
  assert.equal(safeUrl('  javascript:alert(1)'), null)
  assert.equal(safeUrl('java\tscript:alert(1)'), null)
  assert.equal(safeUrl('java\nscript:alert(1)'), null)
})

test('safeUrl rejects other dangerous schemes', () => {
  assert.equal(safeUrl('vbscript:msgbox(1)'), null)
  assert.equal(safeUrl('file:///etc/passwd'), null)
  assert.equal(safeUrl('about:blank'), null)
})

test('safeUrl rejects data:text/html always', () => {
  assert.equal(safeUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(safeUrl('data:text/html,x', { allowDataImage: true }), null)
})

test('safeUrl allows data:image/* only when allowDataImage is set', () => {
  assert.equal(safeUrl('data:image/png;base64,AAAA'), null)
  assert.equal(
    safeUrl('data:image/png;base64,AAAA', { allowDataImage: true }),
    'data:image/png;base64,AAAA',
  )
})

test('safeUrl returns null for nullish input', () => {
  assert.equal(safeUrl(null), null)
  assert.equal(safeUrl(undefined), null)
})

// --- extracted helpers (single source of truth, shared with markdown.js) ---

test('cleanPath strips alias, subheading and leading ./ or /', () => {
  assert.equal(cleanPath('Foo|alias'), 'Foo')
  assert.equal(cleanPath('Foo#heading'), 'Foo')
  assert.equal(cleanPath('./Sub/Bar.md'), 'Sub/Bar.md')
  assert.equal(cleanPath('/Sub/Bar.md'), 'Sub/Bar.md')
  assert.equal(cleanPath('a\\b'), 'a/b')
})

test('isAbsoluteUrl recognizes schemes, protocol-relative and fragments', () => {
  assert.equal(isAbsoluteUrl('http://x'), true)
  assert.equal(isAbsoluteUrl('mailto:a@b'), true)
  assert.equal(isAbsoluteUrl('//host/x'), true)
  assert.equal(isAbsoluteUrl('#frag'), true)
  assert.equal(isAbsoluteUrl('relative/path'), false)
})

test('hasExt and IMAGE_EXT classify file names', () => {
  assert.equal(hasExt('note.md'), true)
  assert.equal(hasExt('Folder/note'), false)
  assert.equal(IMAGE_EXT.test('pic.PNG'), true)
  assert.equal(IMAGE_EXT.test('doc.pdf'), false)
})
