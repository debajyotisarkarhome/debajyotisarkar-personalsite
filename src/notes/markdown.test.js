import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown, toggleTask } from './markdown.js'
import { buildNoteIndex } from './resolve.js'

const n = (id, rel_path, aliases) => {
  const i = rel_path.lastIndexOf('/')
  return { id, name: rel_path.slice(i + 1).replace(/\.md$/i, ''), rel_path, folder: i < 0 ? '' : rel_path.slice(0, i), aliases }
}
const noteIndex = buildNoteIndex([n('n1', 'Foo.md'), n('n2', 'Sub/Bar.md', ['Barry'])])
const attachmentUrl = (p) => `/att/${p}`
const resolveNoteHref = (id) => `#/note/${id}`
const opts = { noteIndex, fromPath: 'x.md', attachmentUrl, resolveNoteHref }
const r = (body, o = {}) => renderMarkdown(body, { ...opts, ...o })

test('frontmatter is hidden from output', () => {
  const out = r('---\ntitle: Secret\ntags: [a]\n---\n# Hello')
  assert.ok(!out.includes('Secret'), out)
  assert.ok(!out.includes('tags:'), out)
  assert.ok(out.includes('Hello'), out)
})

test('resolved wikilink: in-app href, note id, resolved class', () => {
  const out = r('[[Foo]]')
  assert.ok(out.includes('wikilink-resolved'), out)
  assert.ok(out.includes('data-note-id="n1"'), out)
  assert.ok(out.includes('href="#/note/n1"'), out)
})

test('wikilink via path, alias target and display alias', () => {
  assert.ok(r('[[Sub/Bar]]').includes('data-note-id="n2"'))
  assert.ok(r('[[Barry]]').includes('data-note-id="n2"'))
  const out = r('[[Foo#Heading|shown]]')
  assert.ok(out.includes('>shown<') && out.includes('data-note-id="n1"'), out)
})

test('escaped \| alias (table style) resolves', () => {
  const out = r('[[Foo\\|shown]]')
  assert.ok(out.includes('data-note-id="n1"') && out.includes('>shown<'), out)
})

test('unresolved wikilink renders a create affordance', () => {
  const out = r('[[Ghost]]')
  assert.ok(out.includes('wikilink-unresolved'), out)
  assert.ok(out.includes('data-note-title="Ghost"'), out)
  assert.ok(!out.includes('data-note-id'), out)
  assert.ok(!/href=/.test(out), out)
})

test('![[img.png]] renders <img> at attachment URL', () => {
  const out = r('![[img.png]]')
  assert.ok(/<img[^>]*src="\/att\/img\.png"/.test(out), out)
})

test('![[img.png]] resolves through attachmentIndex', async () => {
  const { buildAttachmentIndex } = await import('./resolve.js')
  const attachmentIndex = buildAttachmentIndex([{ rel_path: 'pics/img.png', name: 'img.png', folder: 'pics' }])
  const out = r('![[img.png|200]]', { attachmentIndex })
  assert.ok(out.includes('src="/att/pics/img.png"'), out)
})

test('![[doc.pdf]] renders a download link, not an embed', () => {
  const out = r('![[doc.pdf]]')
  assert.ok(!/<img|<iframe|<embed|<object/.test(out), out)
  assert.ok(/<a [^>]*href="\/att\/doc\.pdf"[^>]*download/.test(out), out)
})

test('![[Foo]] note embed becomes a link to the note', () => {
  const out = r('![[Foo]]')
  assert.ok(out.includes('href="#/note/n1"'), out)
})

test('relative ![](Attachments/x.png) uses attachment URL', () => {
  const out = r('![alt](Attachments/x.png)')
  assert.ok(out.includes('src="/att/Attachments/x.png"'), out)
})

test('relative [t](Note.md) links in-app; path form too', () => {
  assert.ok(r('[t](Foo.md)').includes('href="#/note/n1"'))
  assert.ok(r('[t](Sub/Bar.md)').includes('href="#/note/n2"'))
  assert.ok(r('[t](Foo.md#sec)').includes('href="#/note/n1"'))
})

test('absolute URLs, mailto and #anchors untouched', () => {
  const out = r('![i](https://e.com/a.png) [a](https://e.com/p) [m](mailto:a@b.co) [h](#top)')
  assert.ok(out.includes('src="https://e.com/a.png"'), out)
  assert.ok(out.includes('href="https://e.com/p"'), out)
  assert.ok(out.includes('href="mailto:a@b.co"'), out)
  assert.ok(out.includes('href="#top"'), out)
})

// True if any real HTML tag carries an on* attribute (quoted values removed first,
// so inert text such as `onerror=` inside an escaped value does not count).
const hasEventAttr = (html) =>
  [...html.matchAll(/<[a-z][^>]*>/gi)].some((m) =>
    /\son[a-z]+\s*=/i.test(m[0].replace(/"[^"]*"/g, '""')))
const hasJsUrl = (html) =>
  [...html.matchAll(/<[a-z][^>]*>/gi)].some((m) => /(?:href|src)\s*=\s*["']?\s*javascript:/i.test(m[0]))

test('script tags, javascript: hrefs and handlers never become live markup', () => {
  const out = r('<script>alert(1)</script>\n\n[a](javascript:alert(1))\n\n<img src=x onerror=alert(1)>\n\n<a href="javascript:alert(1)">x</a>')
  assert.ok(!hasJsUrl(out), out)
  assert.ok(!hasEventAttr(out), out)
  assert.ok(!/<img/i.test(out), out)
})

test('malicious wikilink/embed targets cannot inject attributes', () => {
  const out = r('[[x" onmouseover="alert(1)]] ![[a" onerror="alert(1).png]] [t](x" onclick="y.md)')
  assert.ok(!hasEventAttr(out), out)
  assert.ok(!hasJsUrl(out), out)
})

test('relative javascript-ish markdown links are not turned into hrefs', () => {
  const out = r('[a](JaVaScRiPt:alert(1)) ![b](javascript:alert(1)) [[javascript:alert(1)]]')
  assert.ok(!hasJsUrl(out), out)
})

test('hashtag becomes a tag anchor', () => {
  assert.ok(r('hello #world here').includes('data-tag="world"'))
})

test('DOMPurify is the last line of defense: hostile callback URLs are stripped', () => {
  const evil = () => 'javascript:alert(1)'
  const out = r('![[img.png]] [[Foo]]', { attachmentUrl: evil, resolveNoteHref: evil })
  assert.ok(!hasJsUrl(out), out)
})

// --- Task lists -----------------------------------------------------------

test('task list renders checkboxes with document-order indices and checked state', () => {
  const out = r('- [ ] todo\n- [x] done')
  const boxes = [...out.matchAll(/<input[^>]*class="task-checkbox"[^>]*>/g)].map((m) => m[0])
  assert.equal(boxes.length, 2, out)
  assert.ok(boxes[0].includes('data-task="0"') && !boxes[0].includes('checked'), boxes[0])
  assert.ok(boxes[1].includes('data-task="1"') && boxes[1].includes('checked'), boxes[1])
  assert.ok(out.includes('type="checkbox"'), out)
})

test('task list survives DOMPurify (input + type + checked + data-task kept)', () => {
  const out = r('- [X] alpha')
  assert.ok(/<input[^>]*type="checkbox"[^>]*>/.test(out), out)
  assert.ok(/data-task="0"/.test(out), out)
  assert.ok(/checked/.test(out), out)
})

test('task list strips the `[ ]` marker from the rendered text', () => {
  const out = r('- [ ] buy milk')
  assert.ok(out.includes('buy milk'), out)
  assert.ok(!out.includes('[ ] buy milk'), out)
  assert.ok(out.includes('task-item'), out)
})

test('a plain list item is not turned into a checkbox', () => {
  const out = r('- regular item')
  assert.ok(!out.includes('task-checkbox'), out)
})

test('toggleTask flips an unchecked box to checked at the given index', () => {
  assert.equal(toggleTask('- [ ] a\n- [x] b', 0), '- [x] a\n- [x] b')
})

test('toggleTask unchecks a checked box', () => {
  assert.equal(toggleTask('- [ ] a\n- [x] b', 1), '- [ ] a\n- [ ] b')
})

test('toggleTask counts ordered-list tasks and leaves others untouched', () => {
  assert.equal(toggleTask('1. [ ] a\n2. [ ] b', 1), '1. [ ] a\n2. [x] b')
})

test('toggleTask ignores `[ ]` inside fenced code blocks', () => {
  const body = '- [ ] real\n\n```\n- [ ] not a task\n```\n\n- [ ] second'
  // index 1 is the SECOND real task; the fenced `- [ ]` is not counted
  const expected = '- [ ] real\n\n```\n- [ ] not a task\n```\n\n- [x] second'
  assert.equal(toggleTask(body, 1), expected)
})

test('toggleTask out of range returns the body unchanged', () => {
  const body = '- [ ] only'
  assert.equal(toggleTask(body, 5), body)
})
