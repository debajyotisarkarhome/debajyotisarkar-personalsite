import { useEffect, useRef } from 'react'
import { EditorState, Annotation, Transaction } from '@codemirror/state'
import { EditorView, placeholder as placeholderExt, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'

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
export default function MarkdownEditor({ value, onChange, onBlur, placeholder }) {
  const hostRef = useRef(null)
  const viewRef = useRef(null)
  // Latest callbacks, so the once-built editor never calls a stale closure.
  const cbRef = useRef({ onChange, onBlur })
  cbRef.current = { onChange, onBlur }

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value ?? '',
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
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

  return <div className="notes-md-editor" ref={hostRef} />
}
