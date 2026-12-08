import { useState, useRef, useEffect } from 'react'
import Properties from './Properties.jsx'

// Center pane: title, markdown textarea, and live preview. On wide screens
// the two sit side by side; on narrow screens a toggle switches between them.
export default function Editor({
  draft,
  onChange,
  onBlur,
  previewHtml,
  onPreviewClick,
  onDelete,
  onBack,
  saving,
  mobileView,
  setMobileView,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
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
    <section className={`notes-editor view-${mobileView}`}>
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

      <div className="notes-editor-toggle">
        <button
          className={mobileView === 'write' ? 'is-active' : ''}
          onClick={() => setMobileView('write')}
        >
          Write
        </button>
        <button
          className={mobileView === 'preview' ? 'is-active' : ''}
          onClick={() => setMobileView('preview')}
        >
          Preview
        </button>
      </div>

      <div className="notes-editor-panes">
        <textarea
          className="notes-textarea"
          value={draft.body}
          onChange={(e) => onChange({ body: e.target.value })}
          onBlur={onBlur}
          placeholder="Write in markdown. Link notes with [[Title]], tag with #topic."
          aria-label="Note body"
          spellCheck="true"
        />
        <div className="notes-preview">
          <Properties body={draft.body} />
          {/* previewHtml is always the DOMPurify-sanitized output of renderMarkdown */}
          <div
            className="notes-preview-body"
            onClick={onPreviewClick}
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        </div>
      </div>
    </section>
  )
}
