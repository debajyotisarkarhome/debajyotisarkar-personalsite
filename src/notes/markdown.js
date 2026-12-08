import MarkdownIt from 'markdown-it'
import DOMPurify from 'isomorphic-dompurify'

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

// Inline rule: [[Title]] or [[Title|alias]]. The alias is shown; the title
// is what resolves to a note.
function wikilinkPlugin(md) {
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const pos = state.pos
    if (state.src.charCodeAt(pos) !== 0x5b || state.src.charCodeAt(pos + 1) !== 0x5b) {
      return false
    }
    const match = /^\[\[([^\]]+)\]\]/.exec(state.src.slice(pos))
    if (!match) return false
    if (!silent) {
      const [titlePart, aliasPart] = match[1].split('|')
      const token = state.push('wikilink', '', 0)
      token.meta = { title: titlePart.trim(), label: (aliasPart || titlePart).trim() }
    }
    state.pos += match[0].length
    return true
  })

  md.renderer.rules.wikilink = (tokens, idx, _opts, env) => {
    const { title, label } = tokens[idx].meta
    const id = env && typeof env.resolve === 'function' ? env.resolve(title) : null
    const cls = id ? 'wikilink wikilink-resolved' : 'wikilink wikilink-unresolved'
    const idAttr = id ? ` data-note-id="${escapeAttr(id)}"` : ''
    return `<a class="${cls}" data-note-title="${escapeAttr(title)}"${idAttr}>${escapeHtml(label)}</a>`
  }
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

// Render note markdown to sanitized HTML. `resolve(title)` maps a wikilink
// title to a note id (or null when the target does not exist).
export function renderMarkdown(body, { resolve } = {}) {
  const raw = md.render(body || '', { resolve })
  // DOMPurify defaults strip <script>, event handlers, and javascript:/data:
  // URIs, and keep data-* attributes and class — exactly what the wikilink and
  // tag anchors need.
  return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'] })
}
