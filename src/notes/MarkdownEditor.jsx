import { useEffect, useRef } from 'react'
import { EditorState, Annotation, Transaction } from '@codemirror/state'
import { EditorView, placeholder as placeholderExt, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { livePreview, rebuildPreview } from './livepreview/livePreview.js'

// Marks doc replacements that came from the `value` prop (not the user).
const external = Annotation.define()

// Matches the old textarea look (colours come from the --n-* vars).
const theme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'var(--n-bg)', color: 'var(--n-text)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
      fontSize: '0.9rem',
      lineHeight: '1.6',
      overflow: 'auto',
    },
    '.cm-content': { padding: '1.1rem 1.25rem', caretColor: 'var(--n-text)' },
    '.cm-cursor': { borderLeftColor: 'var(--n-text)' },
    '.cm-placeholder': { color: 'var(--n-muted)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
      { backgroundColor: 'rgba(83, 198, 230, 0.25)' },
  },
  { dark: true },
)

// CodeMirror 6 source editor for a note body. Plain-string contract:
// onChange(nextBody) on user edits; `value` changes from outside (e.g.
// switching notes) replace the doc only when they differ from it.
export default function MarkdownEditor({
  value,
  onChange,
  onBlur,
  placeholder,
  opts,
  onToggleTask,
  noteIndex,
  fromPath,
  resolveNoteHref,
  onOpenNote,
  onCreateNote,
  onTag,
  attachmentUrl,
  attachmentIndex,
}) {
  const hostRef = useRef(null)
  const viewRef = useRef(null)
  // Latest callbacks + link data, so the once-built editor never reads a stale
  // closure. Switching notes changes `noteIndex`/`fromPath` and the live
  // callbacks here without rebuilding the editor; the live opts below read from
  // this ref, so a click (or a re-render) always reaches the current note.
  const cbRef = useRef()
  cbRef.current = { onChange, onBlur, onToggleTask, noteIndex, fromPath, resolveNoteHref, onOpenNote, onCreateNote, onTag, attachmentUrl, attachmentIndex }

  // Stable opts object handed to the live-preview plugin once. Its getters and
  // wrapped callbacks delegate to cbRef, so decorations rebuilt after a note
  // switch resolve against the current note and fire the current handlers.
  const liveOptsRef = useRef({
    ...opts,
    get noteIndex() {
      return cbRef.current.noteIndex
    },
    get fromPath() {
      return cbRef.current.fromPath
    },
    get attachmentIndex() {
      return cbRef.current.attachmentIndex
    },
    attachmentUrl: (rel) => cbRef.current.attachmentUrl?.(rel),
    resolveNoteHref: (id, target) => cbRef.current.resolveNoteHref?.(id, target),
    onToggleTask: (i, body) => cbRef.current.onToggleTask?.(i, body),
    onOpenNote: (id) => cbRef.current.onOpenNote?.(id),
    onCreateNote: (title) => cbRef.current.onCreateNote?.(title),
    onTag: (t) => cbRef.current.onTag?.(t),
  })

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value ?? '',
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          // GFM so the tree exposes Strikethrough (and, for later tasks,
          // Table / task-list nodes) for the Live Preview engine to match.
          markdown({ base: markdownLanguage, extensions: [GFM] }),
          livePreview(liveOptsRef.current),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': 'Note body',
            spellcheck: 'true',
          }),
          placeholder ? placeholderExt(placeholder) : [],
          theme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((t) => t.annotation(external)))
              cbRef.current.onChange?.(update.state.doc.toString())
          }),
          EditorView.domEventHandlers({
            blur: () => {
              cbRef.current.onBlur?.()
            },
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // Built once per mount; external value changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const next = value ?? ''
    if (next !== view.state.doc.toString()) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      })
    }
  }, [value])

  // The note/attachment index changes via a React re-render (NotesApp's
  // refreshAll/setRev), which fires NO CodeMirror transaction — so decorations
  // built against the old index would keep stale wikilink styling (and a click
  // could create a duplicate of a now-existing note) until the next keystroke or
  // cursor move. Keyed on the index IDENTITIES, dispatch a benign rebuild-only
  // effect: it changes neither the doc (no onChange/save) nor the selection.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: rebuildPreview.of(null) })
  }, [noteIndex, attachmentIndex])

  return <div className="notes-md-editor" ref={hostRef} />
}
