import { ViewPlugin, Decoration } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { rangesIntersect } from './engine.js'

// Live Preview engine (Obsidian-style).
//
// A ViewPlugin that renders markdown inline by decorating the syntax tree,
// then "reveals" the raw source on whichever line(s) the selection touches so
// the markup is editable where the cursor is. The decoration set is rebuilt
// only over the editor's visible ranges, and only when the doc, selection, or
// viewport changes — a large note must not re-walk the whole document on every
// keystroke.
//
// This file owns inline emphasis only. Later tasks (headings, lists, tasks,
// links, images, tables) extend the engine by adding node-type handlers to the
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

function buildDecorations(view) {
  const { state } = view
  const decos = []
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (nodeRef) => decorateInline(nodeRef, state, decos),
    })
  }
  // `true` → let CodeMirror sort the collected ranges by `from`/side, so we can
  // visit the tree in any order without hitting "Ranges must be added sorted".
  return Decoration.set(decos, true)
}

// `opts` is an open bag: unknown keys are ignored. This task reads none of
// them; later tasks thread in noteIndex, fromPath, resolveNoteHref,
// attachmentUrl, onOpenNote, onTag, onToggleTask without changing this
// signature.
export function livePreview(opts = {}) {
  void opts
  return ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = buildDecorations(view)
      }

      update(update) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildDecorations(update.view)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}
