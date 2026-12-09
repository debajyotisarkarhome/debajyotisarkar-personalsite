import { ViewPlugin, Decoration, WidgetType, EditorView } from '@codemirror/view'
import { StateField, StateEffect } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { rangesIntersect, parsePipeTable, tokenizeInline } from './engine.js'
import { taskIndexAt } from './tasks.js'
import { resolveLink } from '../resolve.js'
import {
  safeUrl,
  isAbsoluteUrl,
  cleanPath,
  attachmentRel,
  parseImageSize,
  IMAGE_EXT,
  hasExt,
} from '../linksem.js'

// Live Preview engine (Obsidian-style).
//
// A ViewPlugin that renders markdown inline by decorating the syntax tree,
// then "reveals" the raw source on whichever line(s) the selection touches so
// the markup is editable where the cursor is. The decoration set is rebuilt
// only over the editor's visible ranges, and only when the doc, selection, or
// viewport changes — a large note must not re-walk the whole document on every
// keystroke.
//
// This file owns inline emphasis and block constructs (headings, quotes, rules,
// lists, code blocks). Later tasks (tasks, links, images, tables) extend the engine by adding node-type handlers to the
// dispatch below; the walk, the reveal rule, and the sorted-build machinery are
// shared and should not need to change.

// Each construct node gets a `mark` (class) across its whole span; its marker
// children get hidden via `replace`. Add new inline construct → class entries
// here; the engine discovers them by node name while walking the tree.
const INLINE_MARKS = {
  StrongEmphasis: 'cm-strong',
  Emphasis: 'cm-em',
  Strikethrough: 'cm-strike',
  InlineCode: 'cm-code',
}

// The marker-character nodes (the `**`, `*`, `~~`, `` ` ``) that are hidden
// when their construct is rendered.
const MARKER_NODES = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark'])

// Built once and reused: a `mark` decoration per content class, and one shared
// zero-width `replace` to hide a marker run.
const CONTENT_MARK = Object.fromEntries(
  Object.entries(INLINE_MARKS).map(([node, cls]) => [node, Decoration.mark({ class: cls })]),
)
const HIDE_MARKER = Decoration.replace({})

// Decorate a single syntax-tree node, pushing zero or more decorations onto
// `decos`. Returns nothing; the tree walk descends into children on its own so
// nested constructs (e.g. bold-inside-italic) are each handled in turn.
function decorateInline(nodeRef, state, decos) {
  const contentMark = CONTENT_MARK[nodeRef.name]
  if (!contentMark) return

  // Reveal rule: if the selection intersects the line(s) this construct spans,
  // leave the raw source untouched so it can be edited. An empty cursor on the
  // line counts (rangesIntersect is inclusive on both boundaries).
  const lineFrom = state.doc.lineAt(nodeRef.from).from
  const lineTo = state.doc.lineAt(nodeRef.to).to
  if (rangesIntersect(state.selection.ranges, lineFrom, lineTo)) return

  // Style the whole construct...
  decos.push(contentMark.range(nodeRef.from, nodeRef.to))
  // ...and hide its own marker characters.
  for (let child = nodeRef.node.firstChild; child; child = child.nextSibling) {
    if (MARKER_NODES.has(child.name)) decos.push(HIDE_MARKER.range(child.from, child.to))
  }
}

// ---------------------------------------------------------------------------
// Block constructs.
//
// Reveal here is PER LINE, like Obsidian: a multi-line construct (quote, code
// block, list) hides its raw syntax on every line except the one(s) the cursor
// is on. So each handler asks `lineRevealed` for the specific line it is about
// to hide syntax on, rather than for the construct's whole span. Line-level
// styling (heading size, quote border, code background) always applies; only
// the hiding of marker characters is gated by the reveal rule.
// ---------------------------------------------------------------------------

const HEADING_LINE = Object.fromEntries(
  [1, 2, 3, 4, 5, 6].map((n) => [`ATXHeading${n}`, Decoration.line({ class: `cm-h${n}` })]),
)
const QUOTE_LINE = Decoration.line({ class: 'cm-blockquote' })
const CODE_LINE = Decoration.line({ class: 'cm-codeblock' })
const CODE_INFO = Decoration.mark({ class: 'cm-codeinfo' })
const NUMBER_MARK = Decoration.mark({ class: 'cm-list-num' })

// Small replace-widgets. `eq` lets CodeMirror reuse the DOM when unchanged.
class RuleWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-hr'
    return el
  }
}
class BulletWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-list-bullet'
    el.textContent = '\u2022'
    return el
  }
}
// Real checkbox replacing `- [ ]`. The index is computed at build time (the set
// is rebuilt on every doc change) and the callback is read from `opts` at click
// time, so it always reaches the current note's handler.
class CheckboxWidget extends WidgetType {
  constructor(checked, index, opts) {
    super()
    this.checked = checked
    this.index = index
    this.opts = opts
  }
  eq(other) {
    return other.checked === this.checked && other.index === this.index
  }
  toDOM(view) {
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.className = 'cm-task-checkbox'
    el.checked = this.checked
    // Don't let the click move the caret into the line (which would reveal it).
    el.addEventListener('mousedown', (e) => e.preventDefault())
    // Toggle against the LIVE CM doc at click time — the same instant the index
    // was computed from — so a fast type-then-click can't toggle/write a stale
    // body (which would revert a just-typed character).
    el.addEventListener('change', () =>
      this.opts.onToggleTask?.(this.index, view.state.doc.toString()),
    )
    return el
  }
  ignoreEvent() {
    return true
  }
}
// Clickable link replacing `[text](url)`, an autolink, or a bare URL. The live
// `opts` is read at toDOM time. External hrefs (http/https/mailto) open in a new
// tab, passed through safeUrl so an unsafe scheme (javascript:, data:text/html,
// …) renders as INERT text with NO live href — never assigned to innerHTML.
// Relative targets resolve to a note via the shared resolver and open it through
// opts.onOpenNote on click.
class LinkWidget extends WidgetType {
  constructor(label, url, opts) {
    super()
    this.label = label
    this.url = url
    this.opts = opts
  }
  eq(other) {
    return other.label === this.label && other.url === this.url
  }
  toDOM() {
    const a = document.createElement('a')
    a.textContent = this.label || this.url
    if (isAbsoluteUrl(this.url)) {
      const safe = safeUrl(this.url)
      if (safe) {
        a.className = 'cm-link'
        a.setAttribute('href', safe)
        a.setAttribute('target', '_blank')
        a.setAttribute('rel', 'noopener')
      } else {
        a.className = 'cm-link cm-link-inert'
      }
    } else {
      const { noteIndex, fromPath } = this.opts
      const id = noteIndex ? resolveLink(this.url, fromPath, noteIndex) : null
      if (id != null) {
        a.className = 'cm-link cm-wikilink'
        const href = this.opts.resolveNoteHref?.(id, this.url)
        if (href) a.setAttribute('href', href)
        a.addEventListener('mousedown', (e) => e.preventDefault())
        a.addEventListener('click', (e) => {
          e.preventDefault()
          this.opts.onOpenNote?.(id)
        })
      } else {
        a.className = 'cm-link cm-wikilink cm-wikilink-unresolved'
      }
    }
    return a
  }
  ignoreEvent() {
    return true
  }
}

// `[[Target]]` / `[[Target|alias]]`. Shows the alias (or the target's base name)
// and, when the target resolves against the live note index, opens that note via
// opts.onOpenNote on click. Unresolved targets are styled and, on click, create the note via opts.onCreateNote.
class WikilinkWidget extends WidgetType {
  constructor(target, display, opts) {
    super()
    this.target = target
    this.display = display
    this.opts = opts
  }
  eq(other) {
    return other.target === this.target && other.display === this.display
  }
  toDOM() {
    const a = document.createElement('a')
    a.textContent = this.display
    const { noteIndex, fromPath } = this.opts
    const id = noteIndex ? resolveLink(this.target, fromPath, noteIndex) : null
    if (id != null) {
      a.className = 'cm-wikilink'
      a.addEventListener('mousedown', (e) => e.preventDefault())
      a.addEventListener('click', (e) => {
        e.preventDefault()
        this.opts.onOpenNote?.(id)
      })
    } else {
      a.className = 'cm-wikilink cm-wikilink-unresolved'
      a.addEventListener('mousedown', (e) => e.preventDefault())
      a.addEventListener('click', (e) => {
        e.preventDefault()
        // Obsidian-style click-to-create, titled like the old preview did.
        const title = cleanPath(this.target).replace(/\.md$/i, '')
        if (title) this.opts.onCreateNote?.(title)
      })
    }
    return a
  }
  ignoreEvent() {
    return true
  }
}

// `#tag`. Click filters the note list by that tag via the live opts.onTag.
class TagWidget extends WidgetType {
  constructor(tag, opts) {
    super()
    this.tag = tag
    this.opts = opts
  }
  eq(other) {
    return other.tag === this.tag
  }
  toDOM() {
    const a = document.createElement('a')
    a.className = 'cm-tag'
    a.textContent = '#' + this.tag
    a.addEventListener('mousedown', (e) => e.preventDefault())
    a.addEventListener('click', (e) => {
      e.preventDefault()
      this.opts.onTag?.(this.tag)
    })
    return a
  }
  ignoreEvent() {
    return true
  }
}

// Inline rendered image, from `![alt](url)` or an `![[embed.png]]`. `src` has
// ALREADY passed through safeUrl (with allowDataImage) at build time, so an
// unsafe scheme never reaches here — a rejected src yields a MissingWidget
// instead. `src` is assigned via setAttribute, never innerHTML. The size hint
// (|w / |wxh on embeds) sets width/height attributes.
class ImageWidget extends WidgetType {
  constructor(src, alt, width, height) {
    super()
    this.src = src
    this.alt = alt
    this.width = width
    this.height = height
  }
  eq(other) {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.width === this.width &&
      other.height === this.height
    )
  }
  toDOM() {
    const img = document.createElement('img')
    img.className = 'cm-image'
    img.setAttribute('src', this.src)
    img.setAttribute('alt', this.alt || '')
    if (this.width) img.setAttribute('width', this.width)
    if (this.height) img.setAttribute('height', this.height)
    return img
  }
  ignoreEvent() {
    return true
  }
}

// Inert marker for an image/attachment whose target could not be resolved (or
// was rejected by safeUrl). Shows the raw target text; never navigates.
class MissingWidget extends WidgetType {
  constructor(label) {
    super()
    this.label = label
  }
  eq(other) {
    return other.label === this.label
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-attachment-missing'
    el.textContent = this.label
    return el
  }
}

// Download link for a resolved NON-image attachment embed (e.g. `![[doc.pdf]]`).
// href is a same-origin attachment URL passed through safeUrl.
class AttachmentWidget extends WidgetType {
  constructor(href, label) {
    super()
    this.href = href
    this.label = label
  }
  eq(other) {
    return other.href === this.href && other.label === this.label
  }
  toDOM() {
    const a = document.createElement('a')
    a.className = 'cm-attachment-link'
    a.textContent = this.label
    a.setAttribute('href', this.href)
    a.setAttribute('download', '')
    return a
  }
  ignoreEvent() {
    return true
  }
}

// A styled inline mark span (cm-strong / cm-em / cm-strike / cm-code), built the
// same way the body's Decoration.mark produces (a span carrying the class).
function markSpan(cls, text) {
  const el = document.createElement('span')
  el.className = cls
  el.textContent = text
  return el
}

// Build the DOM for a standard `[text](url)` cell link, mirroring the body's
// LinkWidget.toDOM. An absolute URL goes through safeUrl: safe -> a navigable
// `<a class="cm-link" target=_blank rel=noopener>`; UNSAFE (e.g. javascript:) ->
// an inert `<span class="cm-link cm-link-inert">` with NO href, so it can never
// navigate. A relative target resolves to a note (cm-wikilink, onOpenNote) or
// styles as unresolved — the same as a bare link in the body.
function buildCellLink(tok, opts) {
  const url = tok.url
  const label = tok.text || url
  if (isAbsoluteUrl(url)) {
    const safe = safeUrl(url)
    if (!safe) return markSpan('cm-link cm-link-inert', label)
    const a = document.createElement('a')
    a.className = 'cm-link'
    a.textContent = label
    a.setAttribute('href', safe)
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener')
    return a
  }
  const a = document.createElement('a')
  a.textContent = label
  const { noteIndex, fromPath } = opts
  const id = noteIndex ? resolveLink(url, fromPath, noteIndex) : null
  if (id != null) {
    a.className = 'cm-link cm-wikilink'
    const href = opts.resolveNoteHref?.(id, url)
    if (href) a.setAttribute('href', href)
    a.addEventListener('mousedown', (e) => e.preventDefault())
    a.addEventListener('click', (e) => {
      e.preventDefault()
      opts.onOpenNote?.(id)
    })
  } else {
    a.className = 'cm-link cm-wikilink cm-wikilink-unresolved'
  }
  return a
}

// Build the DOM for a `[[target]]` / `[[target|display]]` cell wikilink,
// mirroring the body's WikilinkWidget.toDOM (resolve/create click semantics).
function buildCellWikilink(tok, opts) {
  const a = document.createElement('a')
  const display = tok.display || cleanPath(tok.target).replace(/\.md$/i, '') || tok.target
  a.textContent = display
  const { noteIndex, fromPath } = opts
  const id = noteIndex ? resolveLink(tok.target, fromPath, noteIndex) : null
  if (id != null) {
    a.className = 'cm-wikilink'
    a.addEventListener('mousedown', (e) => e.preventDefault())
    a.addEventListener('click', (e) => {
      e.preventDefault()
      opts.onOpenNote?.(id)
    })
  } else {
    a.className = 'cm-wikilink cm-wikilink-unresolved'
    a.addEventListener('mousedown', (e) => e.preventDefault())
    a.addEventListener('click', (e) => {
      e.preventDefault()
      const title = cleanPath(tok.target).replace(/\.md$/i, '')
      if (title) opts.onCreateNote?.(title)
    })
  }
  return a
}

// Build the DOM for a `#tag` cell token, mirroring the body's TagWidget.toDOM.
function buildCellTag(tok, opts) {
  const a = document.createElement('a')
  a.className = 'cm-tag'
  a.textContent = '#' + tok.tag
  a.addEventListener('mousedown', (e) => e.preventDefault())
  a.addEventListener('click', (e) => {
    e.preventDefault()
    opts.onTag?.(tok.tag)
  })
  return a
}

// Render a cell's inline-markdown subset into `parent` from tokenizeInline. EVERY
// node is made with createElement/textContent/setAttribute — NEVER innerHTML — so
// untrusted cell text can never become live markup. Emphasis/code reuse the body's
// cm-* mark classes; links/wikilinks/tags mirror the body widgets exactly (safeUrl
// gating, resolveLink, onOpenNote/onCreateNote/onTag), so a construct behaves and
// looks identical in a cell and in the editor body.
function renderInlineInto(parent, text, opts) {
  for (const tok of tokenizeInline(text)) {
    switch (tok.type) {
      case 'strong':
      case 'em':
      case 'strike':
      case 'code':
        parent.appendChild(
          markSpan(
            { strong: 'cm-strong', em: 'cm-em', strike: 'cm-strike', code: 'cm-code' }[tok.type],
            tok.text,
          ),
        )
        break
      case 'link':
        parent.appendChild(buildCellLink(tok, opts))
        break
      case 'wikilink':
        parent.appendChild(buildCellWikilink(tok, opts))
        break
      case 'tag':
        parent.appendChild(buildCellTag(tok, opts))
        break
      default:
        parent.appendChild(document.createTextNode(tok.text))
    }
  }
}

// A compact signature of which of the table's note-resolving targets (wikilink
// targets + relative standard-link URLs) currently resolve against the live note
// index. Computed at construction from opts.noteIndex/fromPath and compared in
// `eq`: when the index changes (and rebuildPreview fires a field recompute) the
// signature differs, so CodeMirror rebuilds the cell DOM instead of keeping stale
// "unresolved" styling. Tables are rare and small, so this stays cheap.
function tableResolutionSig(source, opts) {
  const { noteIndex, fromPath } = opts
  const { header, rows } = parsePipeTable(source)
  const parts = []
  for (const cell of [...header, ...rows.flat()]) {
    for (const tok of tokenizeInline(cell)) {
      let target = null
      if (tok.type === 'wikilink') target = tok.target
      else if (tok.type === 'link' && !isAbsoluteUrl(tok.url)) target = tok.url
      if (target == null) continue
      const id = noteIndex ? resolveLink(target, fromPath, noteIndex) : null
      parts.push(target + '->' + (id != null))
    }
  }
  return parts.join('|')
}

// Rendered GFM pipe table, off-cursor. Built entirely with createElement /
// textContent / setAttribute (no innerHTML): a cell's inline markdown subset is
// tokenized (tokenizeInline) and rendered node-by-node, so cell text can never
// become live markup even though it now renders bold/links/wikilinks/tags. `eq`
// keys on the source AND a resolution signature, so an unchanged table keeps its
// DOM but a note-index change (see rebuildPreview) refreshes cell wikilinks.
class TableWidget extends WidgetType {
  constructor(source, opts) {
    super()
    this.source = source
    this.opts = opts
    this.sig = tableResolutionSig(source, opts)
  }
  eq(other) {
    return other.source === this.source && other.sig === this.sig
  }
  toDOM() {
    const { header, aligns, rows } = parsePipeTable(this.source)
    const table = document.createElement('table')
    table.className = 'cm-table'
    const setAlign = (cell, i) => {
      if (aligns[i]) cell.style.textAlign = aligns[i]
    }
    if (header.length) {
      const thead = table.createTHead()
      const tr = thead.insertRow()
      header.forEach((text, i) => {
        const th = document.createElement('th')
        renderInlineInto(th, text, this.opts)
        setAlign(th, i)
        tr.appendChild(th)
      })
    }
    const tbody = table.createTBody()
    for (const row of rows) {
      const tr = tbody.insertRow()
      row.forEach((text, i) => {
        const td = tr.insertCell()
        renderInlineInto(td, text, this.opts)
        setAlign(td, i)
      })
    }
    return table
  }
  ignoreEvent() {
    return true
  }
}

const RULE_REPLACE = Decoration.replace({ widget: new RuleWidget() })
const BULLET_REPLACE = Decoration.replace({ widget: new BulletWidget() })
const FM_LINE = Decoration.line({ class: 'cm-frontmatter' })

// True when the cursor/selection touches `line` (so its raw syntax stays shown).
function lineRevealed(state, line) {
  return rangesIntersect(state.selection.ranges, line.from, line.to)
}

// Push `deco` as a line decoration on every line the node spans, clamped to the
// visible range being walked so a huge block doesn't decorate offscreen lines.
function decorateLines(nodeRef, state, decos, range, deco) {
  const first = state.doc.lineAt(Math.max(nodeRef.from, range.from)).number
  const last = state.doc.lineAt(Math.min(nodeRef.to, range.to)).number
  for (let n = first; n <= last; n++) decos.push(deco.range(state.doc.line(n).from))
}

// Hide `[from, to)` plus one trailing space when present (e.g. `# `, `> `).
function hideWithSpace(state, decos, from, to, line) {
  const end = to < line.to && state.doc.sliceString(to, to + 1) === ' ' ? to + 1 : to
  decos.push(HIDE_MARKER.range(from, end))
}

function decorateBlock(nodeRef, state, decos, range, opts) {
  const { name } = nodeRef
  const headingLine = HEADING_LINE[name]
  if (headingLine) {
    const line = state.doc.lineAt(nodeRef.from)
    decos.push(headingLine.range(line.from))
    if (lineRevealed(state, line)) return
    for (let c = nodeRef.node.firstChild; c; c = c.nextSibling) {
      if (c.name === 'HeaderMark') hideWithSpace(state, decos, c.from, c.to, line)
    }
    return
  }
  switch (name) {
    case 'Blockquote':
      decorateLines(nodeRef, state, decos, range, QUOTE_LINE)
      return
    case 'QuoteMark': {
      const line = state.doc.lineAt(nodeRef.from)
      if (!lineRevealed(state, line)) hideWithSpace(state, decos, nodeRef.from, nodeRef.to, line)
      return
    }
    case 'HorizontalRule': {
      const line = state.doc.lineAt(nodeRef.from)
      if (!lineRevealed(state, line)) decos.push(RULE_REPLACE.range(nodeRef.from, nodeRef.to))
      return
    }
    case 'ListMark': {
      const line = state.doc.lineAt(nodeRef.from)
      if (lineRevealed(state, line)) return
      // Task lines get only the checkbox (see TaskMarker), never a bullet.
      if (nodeRef.node.nextSibling?.name === 'Task') return
      if (nodeRef.node.parent?.parent?.name === 'BulletList') {
        decos.push(BULLET_REPLACE.range(nodeRef.from, nodeRef.to))
      } else {
        decos.push(NUMBER_MARK.range(nodeRef.from, nodeRef.to))
      }
      return
    }
    case 'TaskMarker': {
      // Tree: ListItem > [ListMark, Task > TaskMarker]. Replace `- [ ]` whole.
      const mark = nodeRef.node.parent?.prevSibling
      if (mark?.name !== 'ListMark') return
      const line = state.doc.lineAt(nodeRef.from)
      if (lineRevealed(state, line)) return
      const index = taskIndexAt(state.doc, line.number)
      if (index === null) return
      const checked = state.doc.sliceString(nodeRef.from + 1, nodeRef.from + 2) !== ' '
      decos.push(
        Decoration.replace({ widget: new CheckboxWidget(checked, index, opts) }).range(
          mark.from,
          nodeRef.to,
        ),
      )
      return
    }
    case 'FencedCode':
    case 'CodeBlock':
      decorateLines(nodeRef, state, decos, range, CODE_LINE)
      return
    case 'CodeMark': {
      // Inline code's CodeMark is handled by decorateInline; only fences here.
      if (nodeRef.node.parent?.name !== 'FencedCode') return
      const line = state.doc.lineAt(nodeRef.from)
      if (!lineRevealed(state, line)) decos.push(HIDE_MARKER.range(nodeRef.from, nodeRef.to))
      return
    }
    case 'CodeInfo':
      decos.push(CODE_INFO.range(nodeRef.from, nodeRef.to))
      return
  }
}

// ---------------------------------------------------------------------------
// Links, wikilinks and tags.
//
// `[text](url)`, `<autolink>` and bare URLs ARE Lezer nodes (Link / Autolink /
// URL) — decorated from the tree. `[[wikilinks]]` are NOT modelled by Lezer (the
// inner `[Foo]` parses as a bracket with no URL), and `#tag` is just paragraph
// text, so both are found by scanning the source with the SAME rules the
// Reading-view renderer (markdown.js) uses.
// ---------------------------------------------------------------------------

// Decorate a Link / Autolink / bare-URL node. Returns true when it has fully
// rendered the node, so the walk must NOT descend into its children.
function decorateLink(nodeRef, state, decos, opts) {
  const { name } = nodeRef
  if (name !== 'Link' && name !== 'Autolink' && name !== 'URL') return false
  if (name === 'URL') {
    // A URL inside a Link/Autolink is covered by its parent; only bare URLs here.
    const pn = nodeRef.node.parent?.name
    if (pn === 'Link' || pn === 'Autolink') return false
  }

  let urlNode = null
  const marks = []
  if (name === 'URL') {
    urlNode = nodeRef.node
  } else {
    for (let c = nodeRef.node.firstChild; c; c = c.nextSibling) {
      if (c.name === 'URL') urlNode = c
      else if (c.name === 'LinkMark') marks.push(c)
    }
    // No URL child => a shortcut/reference bracket like `[Foo]` (also the inner
    // node of a `[[wikilink]]`). Not an inline link; leave it for the scan.
    if (!urlNode) return false
  }

  // Reveal rule: cursor on the line(s) -> leave raw source editable.
  const lineFrom = state.doc.lineAt(nodeRef.from).from
  const lineTo = state.doc.lineAt(nodeRef.to).to
  if (rangesIntersect(state.selection.ranges, lineFrom, lineTo)) return false

  const url = state.doc.sliceString(urlNode.from, urlNode.to)
  const label =
    name === 'Link' && marks.length >= 2
      ? state.doc.sliceString(marks[0].to, marks[1].from)
      : url
  decos.push(
    Decoration.replace({ widget: new LinkWidget(label, url, opts) }).range(nodeRef.from, nodeRef.to),
  )
  return true
}

// Same wikilink form as markdown.js's wikilinkPlugin, minus the `![[embed]]`
// form (embeds are a later task): a non-escaped `!` before `[[` is excluded.
const WIKILINK_RE = /(?<!!)\[\[([^\]\n]+)\]\]/g
// Same hashtag rule as markdown.js's hashtagPlugin: `#` at a line start or after
// whitespace, followed by tag characters.
const TAG_RE = /(^|\s)#([A-Za-z0-9_/-]+)/gm

// True when `pos` sits inside a construct where wikilinks/tags must not render:
// code, raw HTML, or an actual link's text/url (prevents overlap with links).
function inNoScan(state, pos) {
  for (let node = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent) {
    if (/Code|HTML|Comment|URL|Link|Autolink|Table|Image/.test(node.name)) return true
  }
  return false
}

// Split a wikilink inner (`Target` or `Target|alias`) exactly like markdown.js:
// a `\|` table-escaped pipe is also treated as the alias separator.
function splitWikilink(inner) {
  const m = /^((?:[^|\\]|\\(?!\|))*)\\?\|([\s\S]*)$/.exec(inner)
  const target = (m ? m[1] : inner).trim()
  const alias = m ? m[2].trim() : ''
  return { target, alias }
}

// Scan the visible source for `[[wikilinks]]` and `#tags` and add their widgets.
function scanInline(view, state, decos, opts) {
  // Leading YAML frontmatter stays dimmed raw text: a `#tag`/`[[link]]` inside
  // the `---`…`---` block must not become an interactive widget (the tree-walk
  // handlers already honour this via fmEnd).
  const fmEnd = frontmatterEnd(state)
  for (const range of view.visibleRanges) {
    const text = state.doc.sliceString(range.from, range.to)

    WIKILINK_RE.lastIndex = 0
    for (let m; (m = WIKILINK_RE.exec(text)); ) {
      const from = range.from + m.index
      const to = from + m[0].length
      if (from < fmEnd) continue
      if (inNoScan(state, from)) continue
      const line = state.doc.lineAt(from)
      if (rangesIntersect(state.selection.ranges, line.from, line.to)) continue
      const { target, alias } = splitWikilink(m[1])
      const display = alias || cleanPath(target).replace(/\.md$/i, '') || target
      decos.push(
        Decoration.replace({ widget: new WikilinkWidget(target, display, opts) }).range(from, to),
      )
    }

    TAG_RE.lastIndex = 0
    for (let m; (m = TAG_RE.exec(text)); ) {
      const from = range.from + m.index + m[1].length // skip the leading-whitespace capture
      const to = from + 1 + m[2].length
      if (from < fmEnd) continue
      if (inNoScan(state, from)) continue
      const line = state.doc.lineAt(from)
      if (rangesIntersect(state.selection.ranges, line.from, line.to)) continue
      decos.push(Decoration.replace({ widget: new TagWidget(m[2], opts) }).range(from, to))
    }
  }
}

// ---------------------------------------------------------------------------
// Images, embeds and tables.
// ---------------------------------------------------------------------------

// Build the attachment-resolution env (same shape markdown.js uses) from opts.
function imgEnv(opts) {
  return { attachmentIndex: opts.attachmentIndex, fromPath: opts.fromPath }
}

// Turn a resolved vault rel_path into an attachment URL, then through safeUrl so
// a hostile attachmentUrl() (or an unsafe/absolute return) can never produce a
// live src. `allowDataImage` lets raster data-images through (svg is rejected).
function attachmentSrc(opts, rel) {
  const url = opts.attachmentUrl ? opts.attachmentUrl(rel) : rel
  return safeUrl(url, { allowDataImage: true })
}

// Decorate an `Image` node: `![alt](url)` (has a URL child) or the embed form
// `![[target]]` (wraps an inner Link, no URL child). Returns true when it has
// rendered the node (so the walk must not descend into its markers). Returns
// false when the cursor reveals the line — the raw markdown stays editable.
function decorateImage(nodeRef, state, decos, opts) {
  if (nodeRef.name !== 'Image') return false
  const lineFrom = state.doc.lineAt(nodeRef.from).from
  const lineTo = state.doc.lineAt(nodeRef.to).to
  if (rangesIntersect(state.selection.ranges, lineFrom, lineTo)) return false

  let urlNode = null
  let linkNode = null
  const marks = []
  for (let c = nodeRef.node.firstChild; c; c = c.nextSibling) {
    if (c.name === 'URL') urlNode = c
    else if (c.name === 'Link') linkNode = c
    else if (c.name === 'LinkMark') marks.push(c)
  }

  const replace = (widget) =>
    decos.push(Decoration.replace({ widget }).range(nodeRef.from, nodeRef.to))
  const env = imgEnv(opts)

  if (urlNode) {
    // Standard markdown image. Alt is the text between `![` and `]`.
    const url = state.doc.sliceString(urlNode.from, urlNode.to)
    const alt = marks.length >= 2 ? state.doc.sliceString(marks[0].to, marks[1].from) : ''
    const t = cleanPath(url)
    let src = null
    if (isAbsoluteUrl(url)) {
      src = safeUrl(url, { allowDataImage: true })
    } else if (IMAGE_EXT.test(t) || !hasExt(t)) {
      const rel = attachmentRel(url, env, { relativeToNote: true })
      if (rel) src = attachmentSrc(opts, rel)
    } else {
      // Relative non-image target -> a download link, like the Reading view.
      const rel = attachmentRel(url, env, { relativeToNote: true })
      const href = rel ? safeUrl(opts.attachmentUrl ? opts.attachmentUrl(rel) : rel) : null
      replace(href ? new AttachmentWidget(href, alt || t) : new MissingWidget(alt || t))
      return true
    }
    replace(src ? new ImageWidget(src, alt) : new MissingWidget(alt || t || url))
    return true
  }

  if (linkNode) {
    // Embed `![[target|hint]]`: the inner Link spans `[target|hint]`.
    const inner = state.doc.sliceString(linkNode.from + 1, linkNode.to - 1)
    const { target, alias } = splitWikilink(inner)
    const t = cleanPath(target)
    if (!hasExt(t) || /\.md$/i.test(t)) {
      // Note embed -> render as a wikilink (Task 5's widget).
      const display = alias || t.replace(/\.md$/i, '') || target
      replace(new WikilinkWidget(target, display, opts))
      return true
    }
    const rel = attachmentRel(target, env, { relativeToNote: false })
    if (!rel) {
      replace(new MissingWidget(t))
      return true
    }
    if (IMAGE_EXT.test(t)) {
      const { width, height } = parseImageSize(alias)
      const alt = width ? t : alias || t
      const src = attachmentSrc(opts, rel)
      replace(src ? new ImageWidget(src, alt, width, height) : new MissingWidget(t))
      return true
    }
    // Resolved non-image attachment -> a download link.
    const href = safeUrl(opts.attachmentUrl ? opts.attachmentUrl(rel) : rel)
    replace(href ? new AttachmentWidget(href, t) : new MissingWidget(t))
    return true
  }

  return false
}

// Render a `Table` node as a `<table>` BLOCK widget. Reveal is at table
// granularity: if the selection touches any of the table's lines the raw
// pipe-table source is left editable; otherwise the whole block is replaced.
// A block replace decoration may NOT be emitted from a ViewPlugin, so tables
// are collected in a dedicated StateField (tableField) rather than in the main
// view-plugin walk.
function decorateTable(nodeRef, state, decos, opts) {
  const first = state.doc.lineAt(nodeRef.from)
  const last = state.doc.lineAt(nodeRef.to)
  if (rangesIntersect(state.selection.ranges, first.from, last.to)) return
  const source = state.doc.sliceString(first.from, last.to)
  decos.push(
    Decoration.replace({ widget: new TableWidget(source, opts), block: true }).range(
      first.from,
      last.to,
    ),
  )
}

// Collect block table decorations over the WHOLE document (a StateField has no
// viewport). Tables are rare, and the top-level-only scan (never descending
// into a block's children) keeps this to one pass over the document's top-level
// nodes per doc/selection change.
function buildTableDecos(state, opts) {
  const decos = []
  syntaxTree(state).iterate({
    enter: (nodeRef) => {
      if (nodeRef.name === 'Document') return undefined // descend to its children
      if (nodeRef.name === 'Table') decorateTable(nodeRef, state, decos, opts)
      return false // don't descend into a block's children
    },
  })
  return Decoration.set(decos, true)
}

// Tables live in their own StateField because they render as block widgets,
// which the view plugin cannot provide. Recomputed on every doc or selection
// change (so the reveal-on-cursor rule applies), the same triggers the plugin
// uses minus the viewport (irrelevant to a whole-document table scan).
function tableField(opts) {
  return StateField.define({
    create: (state) => buildTableDecos(state, opts),
    update(value, tr) {
      // Recompute on doc/selection change (reveal-on-cursor) AND on rebuildPreview
      // (an out-of-CM note-index change), so a cell `[[Link]]` that becomes
      // resolvable refreshes — parity with the view plugin's F1 fix.
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(rebuildPreview))) {
        return buildTableDecos(tr.state, opts)
      }
      return value
    },
    provide: (f) => EditorView.decorations.from(f),
  })
}

// Leading YAML frontmatter span (end offset, else 0). Uses the SAME regex as
// markdown.js's splitFrontmatter (replicated here, not imported, so the editor
// bundle doesn't pull in markdown-it). Only matches at the very start of the
// doc. A bounded prefix is read; frontmatter larger than that is not special-cased.
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/
function frontmatterEnd(state) {
  if (state.doc.sliceString(0, 3) !== '---') return 0
  const head = state.doc.sliceString(0, Math.min(state.doc.length, 16384))
  const m = FRONTMATTER_RE.exec(head)
  return m ? m[0].length : 0
}

function buildDecorations(view, opts) {
  const { state } = view
  const decos = []
  // The leading frontmatter block (if any) renders as a dimmed raw region: its
  // opening `---` would otherwise parse as a HorizontalRule and its keys as a
  // setext heading, so every node fully inside the span is suppressed below and
  // the lines are dimmed.
  const fmEnd = frontmatterEnd(state)
  for (const range of view.visibleRanges) {
    syntaxTree(state).iterate({
      from: range.from,
      to: range.to,
      enter: (nodeRef) => {
        // Inside frontmatter: suppress the HR/setext mis-render, keep raw text.
        if (fmEnd && nodeRef.from < fmEnd && nodeRef.to <= fmEnd) return false
        // A fully-rendered image/link replaces its span; don't descend. (Tables
        // are block widgets, which a ViewPlugin may not emit — see tableField.)
        if (decorateImage(nodeRef, state, decos, opts)) return false
        if (decorateLink(nodeRef, state, decos, opts)) return false
        decorateInline(nodeRef, state, decos)
        decorateBlock(nodeRef, state, decos, range, opts)
      },
    })
  }
  if (fmEnd) {
    const last = state.doc.lineAt(Math.min(fmEnd - 1, state.doc.length - 1))
    for (let n = 1; n <= last.number; n++) decos.push(FM_LINE.range(state.doc.line(n).from))
  }
  scanInline(view, state, decos, opts)
  // `true` → let CodeMirror sort the collected ranges by `from`/side, so we can
  // visit the tree in any order without hitting "Ranges must be added sorted".
  return Decoration.set(decos, true)
}

// `opts` is an open bag: unknown keys are ignored. Reads `onToggleTask`, plus
// for links/wikilinks/tags: `noteIndex` and `fromPath` (data — read at build
// time so a note switch picks up the current note), `resolveNoteHref` (id ->
// in-app href), and the LIVE callbacks `onOpenNote(id)` / `onTag(tag)`. For
// images/embeds it also reads `attachmentUrl(rel)` (-> src) and `attachmentIndex`
// (data) the same way. The callbacks and data are read through getters on the
// object MarkdownEditor passes, so the once-built editor always sees the current
// note's values.
// Dispatched (with no doc/selection change) to force a decoration rebuild when
// the note/attachment index changes outside CodeMirror — e.g. after NotesApp's
// refreshAll — so a just-resolvable `[[Link]]` stops showing stale styling.
export const rebuildPreview = StateEffect.define()

export function livePreview(opts = {}) {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view, opts)
      }

      update(update) {
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.transactions.some((tr) => tr.effects.some((e) => e.is(rebuildPreview)))
        ) {
          this.decorations = buildDecorations(update.view, opts)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
  // The plugin handles inline/line decorations; the field handles block table
  // widgets (which a plugin may not emit). Order is irrelevant — CodeMirror
  // merges all decoration sources.
  return [plugin, tableField(opts)]
}
