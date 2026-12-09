import { ViewPlugin, Decoration, WidgetType } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { rangesIntersect } from './engine.js'
import { taskIndexAt } from './tasks.js'
import { resolveLink } from '../resolve.js'
import { safeUrl, isAbsoluteUrl, cleanPath } from '../linksem.js'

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
  toDOM() {
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.className = 'cm-task-checkbox'
    el.checked = this.checked
    // Don't let the click move the caret into the line (which would reveal it).
    el.addEventListener('mousedown', (e) => e.preventDefault())
    el.addEventListener('change', () => this.opts.onToggleTask?.(this.index))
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
// opts.onOpenNote on click. Unresolved targets are styled but non-navigating.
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

const RULE_REPLACE = Decoration.replace({ widget: new RuleWidget() })
const BULLET_REPLACE = Decoration.replace({ widget: new BulletWidget() })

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
    if (/Code|HTML|Comment|URL|Link|Autolink/.test(node.name)) return true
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
  for (const range of view.visibleRanges) {
    const text = state.doc.sliceString(range.from, range.to)

    WIKILINK_RE.lastIndex = 0
    for (let m; (m = WIKILINK_RE.exec(text)); ) {
      const from = range.from + m.index
      const to = from + m[0].length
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
      if (inNoScan(state, from)) continue
      const line = state.doc.lineAt(from)
      if (rangesIntersect(state.selection.ranges, line.from, line.to)) continue
      decos.push(Decoration.replace({ widget: new TagWidget(m[2], opts) }).range(from, to))
    }
  }
}

function buildDecorations(view, opts) {
  const { state } = view
  const decos = []
  for (const range of view.visibleRanges) {
    syntaxTree(state).iterate({
      from: range.from,
      to: range.to,
      enter: (nodeRef) => {
        // A fully-rendered link replaces its whole span; don't descend into it.
        if (decorateLink(nodeRef, state, decos, opts)) return false
        decorateInline(nodeRef, state, decos)
        decorateBlock(nodeRef, state, decos, range, opts)
      },
    })
  }
  scanInline(view, state, decos, opts)
  // `true` → let CodeMirror sort the collected ranges by `from`/side, so we can
  // visit the tree in any order without hitting "Ranges must be added sorted".
  return Decoration.set(decos, true)
}

// `opts` is an open bag: unknown keys are ignored. Reads `onToggleTask`, plus
// for links/wikilinks/tags: `noteIndex` and `fromPath` (data — read at build
// time so a note switch picks up the current note), `resolveNoteHref` (id ->
// in-app href), and the LIVE callbacks `onOpenNote(id)` / `onTag(tag)`. The
// callbacks and data are read through getters on the object MarkdownEditor
// passes, so the once-built editor always sees the current note's values.
export function livePreview(opts = {}) {
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view, opts)
      }

      update(update) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildDecorations(update.view, opts)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}
