import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeUrl, cleanPath, isAbsoluteUrl, hasExt, IMAGE_EXT, parseImageSize } from './linksem.js'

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

test('safeUrl rejects data:image/svg+xml even with allowDataImage (SVG XSS)', () => {
  // SVG can execute script, so it is never a safe image src.
  assert.equal(safeUrl('data:image/svg+xml,<svg onload=alert(1)></svg>'), null)
  assert.equal(
    safeUrl('data:image/svg+xml,<svg onload=alert(1)></svg>', { allowDataImage: true }),
    null,
  )
  assert.equal(safeUrl('data:image/svg+xml;base64,PHN2Zz4=', { allowDataImage: true }), null)
  // A raster image still passes with the flag.
  assert.equal(
    safeUrl('data:image/png;base64,AAAA', { allowDataImage: true }),
    'data:image/png;base64,AAAA',
  )
})

test('safeUrl allows only known raster data-image subtypes with the flag', () => {
  for (const s of [
    'data:image/jpeg;base64,/9j/',
    'data:image/gif;base64,R0lGOD',
    'data:image/webp;base64,UklGR',
    'data:image/bmp;base64,Qk0',
    'data:image/avif;base64,AAAA',
  ]) {
    assert.equal(safeUrl(s, { allowDataImage: true }), s, s)
  }
  // Unknown / made-up subtypes are rejected even with the flag.
  assert.equal(safeUrl('data:image/x-evil;base64,AAAA', { allowDataImage: true }), null)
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

test('parseImageSize reads width-only and WxH hints, ignores captions', () => {
  assert.deepEqual(parseImageSize('200'), { width: '200', height: null })
  assert.deepEqual(parseImageSize('200x100'), { width: '200', height: '100' })
  assert.deepEqual(parseImageSize(' 320x240 '), { width: '320', height: '240' })
  assert.deepEqual(parseImageSize('a caption'), { width: null, height: null })
  assert.deepEqual(parseImageSize(''), { width: null, height: null })
  assert.deepEqual(parseImageSize(null), { width: null, height: null })
})
