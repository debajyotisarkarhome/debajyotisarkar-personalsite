import { lazy, Suspense, useState, useRef, useEffect, useMemo, Component } from 'react'
import Properties from './Properties.jsx'
import { toggleTask } from './markdown.js'

// CodeMirror is heavy; keep it out of the main entry.
// A rejected lazy stays rejected, so each retry builds a fresh one.
function loadMarkdownEditor() {
  return lazy(() => import('./MarkdownEditor.jsx'))
}

// Catches a rejected lazy import (e.g. offline) and offers a retry, keeping the
// note editable with a plain textarea meanwhile. Mirrors DrawingEditor's LoadGuard.
class LoadGuard extends Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) {
      const { body, onBodyChange, onBlur, onRetry } = this.props
      return (
        <div className="notes-md-editor notes-md-fallback">
          <div className="notes-drawing-msg" role="alert">
            Couldn't load the rich editor.{' '}
            <button
              type="button"
              className="notes-btn"
              onClick={() => {
                this.setState({ failed: false })
                onRetry()
              }}
            >
              Retry
            </button>
          </div>
          <textarea
            className="notes-md-fallback-text"
            value={body}
            onChange={(e) => onBodyChange(e.target.value)}
            onBlur={onBlur}
            aria-label="Note body"
          />
        </div>
      )
    }
    return this.props.children
  }
}

// Center pane: title, the frontmatter properties strip, then the Live Preview
// editor as the single markdown surface (no Write/Preview toggle).
export default function Editor({
  draft,
  onChange,
  onBlur,
  onDelete,
  onBack,
  saving,
  noteIndex,
  fromPath,
  resolveNoteHref,
  onOpenNote,
  onCreateNote,
  onTag,
  attachmentUrl,
  attachmentIndex,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const MarkdownEditor = useMemo(() => loadMarkdownEditor(), [attempt])
  const confirmTimer = useRef(null)

  useEffect(() => () => clearTimeout(confirmTimer.current), [])

  function handleDelete() {
    if (confirmDelete) {
      clearTimeout(confirmTimer.current)
      setConfirmDelete(false)
      onDelete()
    } else {
      setConfirmDelete(true)
      confirmTimer.current = setTimeout(() => setConfirmDelete(false), 3000)
    }
  }

  return (
    <section className="notes-editor">
      <header className="notes-editor-head">
        <button
          type="button"
          className="notes-editor-back"
          onClick={onBack}
          aria-label="Back to notes list"
        >
          ‹ Notes
        </button>
        <input
          className="notes-title-input"
          value={draft.title}
          onChange={(e) => onChange({ title: e.target.value })}
          onBlur={onBlur}
          placeholder="Untitled"
          aria-label="Note title"
        />
        <span className="notes-save-state" aria-live="polite">
          {saving ? 'Saving…' : 'Saved'}
        </span>
        <button
          className={`notes-btn notes-btn-danger${confirmDelete ? ' is-armed' : ''}`}
          onClick={handleDelete}
        >
          {confirmDelete ? 'Confirm?' : 'Delete'}
        </button>
      </header>

      <div className="notes-editor-props">
        <Properties body={draft.body} />
      </div>

      <div className="notes-editor-panes">
        <LoadGuard
          body={draft.body}
          onBodyChange={(body) => onChange({ body })}
          onBlur={onBlur}
          onRetry={() => setAttempt((n) => n + 1)}
        >
          <Suspense fallback={<div className="notes-md-editor notes-md-loading">Loading editor…</div>}>
            <MarkdownEditor
              value={draft.body}
              onChange={(body) => onChange({ body })}
              onBlur={onBlur}
              onToggleTask={(i, body) => onChange({ body: toggleTask(body, i) })}
              noteIndex={noteIndex}
              fromPath={fromPath}
              resolveNoteHref={resolveNoteHref}
              onOpenNote={onOpenNote}
              onCreateNote={onCreateNote}
              onTag={onTag}
              attachmentUrl={attachmentUrl}
              attachmentIndex={attachmentIndex}
              placeholder="Write in markdown. Link notes with [[Title]], tag with #topic."
            />
          </Suspense>
        </LoadGuard>
      </div>
    </section>
  )
}
