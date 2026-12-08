import MarkdownIt from 'markdown-it'
import DOMPurify from 'isomorphic-dompurify'
import { resolveLink, resolveAttachment } from './resolve.js'

// Same split as server/src/parse.mjs splitFrontmatter.
export function splitFrontmatter(body) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(body)
  return m ? { frontmatter: m[1], rest: body.slice(m[0].length) } : { frontmatter: null, rest: body }
}

function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i
const hasExt = (t) => /\.[^/.]+$/.test(t)
const isAbsoluteUrl = (u) => /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u.trim())
const dirOf = (p) => {
  const i = String(p ?? '').lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

function safeDecode(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

// Strip |alias, #sub and a leading ./ or / from a link target.
function cleanPath(t) {
  let x = String(t)
  const pipe = x.indexOf('|')
  if (pipe >= 0) x = x.slice(0, pipe)
  const hash = x.indexOf('#')
  if (hash >= 0) x = x.slice(0, hash)
  return safeDecode(x).trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '')
}

// Resolve an attachment target to a vault rel_path, or null.
function attachmentRel(target, env, { relativeToNote }) {
  const t = cleanPath(target)
  if (!t) return null
  if (env.attachmentIndex) {
    const hit = resolveAttachment(t, env.fromPath, env.attachmentIndex)
    if (hit) return hit
    if (relativeToNote === false) return null
  }
  if (relativeToNote && !t.includes('/')) {
    const d = dirOf(env.fromPath)
    return d ? `${d}/${t}` : t
  }
  return t
}

function noteAnchor(env, target, label) {
  const id = env.noteIndex ? resolveLink(target, env.fromPath, env.noteIndex) : null
  const title = cleanPath(target).replace(/\.md$/i, '')
  if (id == null) {
    return `<a class="wikilink wikilink-unresolved" data-note-title="${escapeAttr(title)}">${escapeHtml(label)}</a>`
  }
  const href =
    typeof env.resolveNoteHref === 'function' ? env.resolveNoteHref(id, target) : null
  const hrefAttr = href ? ` href="${escapeAttr(href)}"` : ''
  return `<a class="wikilink wikilink-resolved" data-note-title="${escapeAttr(title)}" data-note-id="${escapeAttr(id)}"${hrefAttr}>${escapeHtml(label)}</a>`
}

function downloadAnchor(env, rel, label) {
  const url = env.attachmentUrl ? env.attachmentUrl(rel) : rel
  return `<a class="attachment-link" href="${escapeAttr(url)}" download>${escapeHtml(label)}</a>`
}

// Inline rule: [[Target]], [[Target|alias]] and the embed form ![[Target]].
// The alias is shown; the target is what resolves. A `\|` (table-escaped pipe)
// is treated as the alias separator too.
function wikilinkPlugin(md) {
  md.inline.ruler.before('image', 'wikilink', (state, silent) => {
    const pos = state.pos
    const embed = state.src.charCodeAt(pos) === 0x21
    const start = embed ? pos + 1 : pos
    if (state.src.charCodeAt(start) !== 0x5b || state.src.charCodeAt(start + 1) !== 0x5b) {
      return false
    }
    const match = /^\[\[([^\]\n]+)\]\]/.exec(state.src.slice(start))
    if (!match) return false
    if (!silent) {
      const inner = match[1]
      const m = /^((?:[^|\\]|\\(?!\|))*)\\?\|([\s\S]*)$/.exec(inner)
      const target = (m ? m[1] : inner).trim()
      const alias = m ? m[2].trim() : ''
      const token = state.push(embed ? 'wikiembed' : 'wikilink', '', 0)
      token.meta = { target, alias }
    }
    state.pos = start + match[0].length
    return true
  })

  md.renderer.rules.wikilink = (tokens, idx, _o, env) => {
    const { target, alias } = tokens[idx].meta
    return noteAnchor(env, target, alias || cleanPath(target).replace(/\.md$/i, '') || target)
  }

  md.renderer.rules.wikiembed = (tokens, idx, _o, env) => {
    const { target, alias } = tokens[idx].meta
    const t = cleanPath(target)
    if (!hasExt(t) || /\.md$/i.test(t)) {
      // Note embed: rendered as a link to the note.
      return noteAnchor(env, target, alias || t.replace(/\.md$/i, '') || target)
    }
    const rel = attachmentRel(target, env, { relativeToNote: false })
    if (!rel) {
      return `<span class="attachment-missing">${escapeHtml(t)}</span>`
    }
    if (IMAGE_EXT.test(t)) {
      const url = env.attachmentUrl ? env.attachmentUrl(rel) : rel
      // |200 or |200x100 are Obsidian size hints; anything else is alt text.
      const size = /^(\d+)(?:x(\d+))?$/.exec(alias)
      const w = size ? ` width="${size[1]}"` : ''
      const h = size && size[2] ? ` height="${size[2]}"` : ''
      const alt = size ? t : alias || t
      return `<img src="${escapeAttr(url)}" alt="${escapeAttr(alt)}"${w}${h}>`
    }
    return downloadAnchor(env, rel, t)
  }

  // Standard markdown: rewrite RELATIVE image src / link href.
  md.renderer.rules.image = (tokens, idx, _o, env) => {
    const token = tokens[idx]
    const src = token.attrGet('src') || ''
    const alt = token.content
    if (!src || isAbsoluteUrl(src)) {
      return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}">`
    }
    const rel = attachmentRel(src, env, { relativeToNote: true })
    const t = cleanPath(src)
    if (IMAGE_EXT.test(t) || !hasExt(t)) {
      const url = env.attachmentUrl ? env.attachmentUrl(rel) : rel
      return `<img src="${escapeAttr(url)}" alt="${escapeAttr(alt)}">`
    }
    return downloadAnchor(env, rel, alt || t)
  }

  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, opts, _env, self) => self.renderToken(tokens, idx, opts))
  md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
    const token = tokens[idx]
    const href = token.attrGet('href') || ''
    if (!href || isAbsoluteUrl(href)) return defaultLinkOpen(tokens, idx, opts, env, self)
    const t = cleanPath(href)
    if (!hasExt(t) || /\.md$/i.test(t)) {
      const id = env.noteIndex ? resolveLink(href, env.fromPath, env.noteIndex) : null
      if (id == null) {
        token.attrs = [
          ['class', 'wikilink wikilink-unresolved'],
          ['data-note-title', t.replace(/\.md$/i, '')],
        ]
      } else {
        const to = typeof env.resolveNoteHref === 'function' ? env.resolveNoteHref(id, href) : null
        token.attrs = [
          ['class', 'wikilink wikilink-resolved'],
          ['data-note-title', t.replace(/\.md$/i, '')],
          ['data-note-id', String(id)],
          ...(to ? [['href', to]] : []),
        ]
      }
    } else {
      const rel = attachmentRel(href, env, { relativeToNote: true })
      token.attrSet('href', env.attachmentUrl ? env.attachmentUrl(rel) : rel)
      token.attrSet('download', '')
    }
    return defaultLinkOpen(tokens, idx, opts, env, self)
  }
}

// Task lists: `- [ ]` / `- [x]` become interactive checkboxes. Each checkbox
// carries a data-task index in document order; the UI toggles the matching
// source line (see toggleTask). Works for ordered and unordered list items.
function taskListPlugin(md) {
  md.core.ruler.after('inline', 'task-lists', (state) => {
    const tokens = state.tokens
    let index = 0
    for (let i = 2; i < tokens.length; i++) {
      const t = tokens[i]
      if (
        t.type !== 'inline' ||
        tokens[i - 1].type !== 'paragraph_open' ||
        tokens[i - 2].type !== 'list_item_open' ||
        !/^\[[ xX]\][ \t]/.test(t.content)
      ) {
        continue
      }
      const checked = t.content[1] !== ' '
      const children = t.children || []
      if (children[0] && children[0].type === 'text') {
        children[0].content = children[0].content.replace(/^\[[ xX]\][ \t]+/, '')
      }
      const box = new state.Token('html_inline', '', 0)
      box.content = `<input type="checkbox" class="task-checkbox" data-task="${index}"${checked ? ' checked' : ''}>`
      children.unshift(box)
      t.children = children
      tokens[i - 2].attrJoin('class', 'task-item')
      index += 1
    }
  })
}

// Flip the index-th task marker (`[ ]` <-> `[x]`) in the markdown source, in
// document order, skipping fenced code blocks so a `[ ]` in a code sample never
// shifts the count. Pure: returns the new body, or the original if index is out
// of range.
export function toggleTask(body, index) {
  const lines = String(body ?? '').split('\n')
  const taskRe = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/
  let inFence = false
  let count = -1
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (taskRe.test(lines[i])) {
      count += 1
      if (count === index) {
        lines[i] = lines[i].replace(/\[[ xX]\]/, (mk) => (mk === '[ ]' ? '[x]' : '[ ]'))
        break
      }
    }
  }
  return lines.join('\n')
}

// Inline rule: #tag, when at the start of inline content or after whitespace.
function hashtagPlugin(md) {
  md.inline.ruler.before('emphasis', 'hashtag', (state, silent) => {
    const pos = state.pos
    if (state.src.charCodeAt(pos) !== 0x23 /* # */) return false
    if (pos > 0) {
      const prev = state.src.charCodeAt(pos - 1)
      if (prev !== 0x20 && prev !== 0x0a && prev !== 0x09) return false
    }
    const match = /^#([A-Za-z0-9_/-]+)/.exec(state.src.slice(pos))
    if (!match) return false
    if (!silent) {
      const token = state.push('hashtag', '', 0)
      token.meta = { tag: match[1] }
    }
    state.pos += match[0].length
    return true
  })

  md.renderer.rules.hashtag = (tokens, idx) => {
    const tag = tokens[idx].meta.tag
    return `<a class="tag" data-tag="${escapeAttr(tag)}">#${escapeHtml(tag)}</a>`
  }
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })
  .use(wikilinkPlugin)
  .use(hashtagPlugin)
  .use(taskListPlugin)

// Render note markdown to sanitized HTML. Leading frontmatter is hidden.
// Options: noteIndex (buildNoteIndex), fromPath (rel_path of the note being
// rendered), attachmentUrl(relPath) -> url, resolveNoteHref(noteId) -> href,
// and optionally attachmentIndex (buildAttachmentIndex).
export function renderMarkdown(body, opts = {}) {
  const { rest } = splitFrontmatter(body || '')
  const raw = md.render(rest, opts)
  // DOMPurify defaults strip <script>, event handlers, and javascript:/data:
  // URIs, and keep data-* attributes and class — exactly what the wikilink and
  // tag anchors need.
  return DOMPurify.sanitize(raw, { ADD_ATTR: ['target', 'download'] })
}
