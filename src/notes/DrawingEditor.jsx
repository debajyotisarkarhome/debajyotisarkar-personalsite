import { lazy, Suspense, useState, useRef, useEffect, useMemo, Component } from 'react'
import { sceneFromBody, sceneKey, createDrawingSaver } from './drawing.js'

// serializeAsJSON is captured in the same factory that loads the canvas, so it
// is set before the canvas can emit any onChange.
let serializeFn = null

// Library + its CSS load lazily so they land in a separate chunk.
function loadExcalidraw() {
  return lazy(() =>
    Promise.all([import('@excalidraw/excalidraw'), import('@excalidraw/excalidraw/index.css')]).then(
      ([m]) => {
        serializeFn = m.serializeAsJSON
        return {
          default: function Canvas({ initialData, onChange }) {
            return <m.Excalidraw initialData={initialData} onChange={onChange} theme="dark" />
          },
        }
      },
    ),
  )
}

// Catches a rejected lazy import (e.g. offline) and offers a retry.
class LoadGuard extends Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="notes-drawing-msg" role="alert">
          Couldn't load the drawing editor.{' '}
          <button
            type="button"
            className="notes-btn"
            onClick={() => {
              this.setState({ failed: false })
              this.props.onRetry()
            }}
          >
            Retry
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export default function DrawingEditor({ noteId, draft, commitDrawing, onBack, saving, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const confirmTimer = useRef(null)
  const commitRef = useRef(commitDrawing)
  commitRef.current = commitDrawing
  // The saver is bound to the drawing id captured at mount, never a late-resolved active id.
  const saver = useRef(null)
  if (!saver.current) {
    saver.current = createDrawingSaver({ id: noteId, commit: (id, body) => commitRef.current(id, body) })
  }

  // Initial scene is read once per mount; the parent must key this component per drawing.
  const initialData = useMemo(() => {
    const s = sceneFromBody(draft.body)
    return { elements: s.elements, appState: s.appState, files: s.files }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const Canvas = useMemo(() => loadExcalidraw(), [attempt])

  useEffect(
    () => () => {
      clearTimeout(confirmTimer.current)
      saver.current.flush() // commits to the mount-time id before unmounting
    },
    [],
  )

  function handleCanvasChange(elements, appState, files) {
    // Compares elements+files only (not appState), so pan/zoom/selection never save.
    saver.current.schedule(sceneKey(elements, files), () =>
      serializeFn ? serializeFn(elements, appState, files, 'local') : null,
    )
  }

  function handleDelete() {
    if (confirmDelete) {
      clearTimeout(confirmTimer.current)
      saver.current.cancel()
      setConfirmDelete(false)
      onDelete()
    } else {
      setConfirmDelete(true)
      confirmTimer.current = setTimeout(() => setConfirmDelete(false), 3000)
    }
  }

  return (
    <section className="notes-editor notes-drawing">
      <header className="notes-editor-head">
        <button
          type="button"
          className="notes-editor-back"
          onClick={onBack}
          aria-label="Back to notes list"
        >
          ‹ Notes
        </button>
        <span className="notes-drawing-title">{draft.title || 'Untitled drawing'}</span>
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
      <div className="notes-drawing-canvas">
        <LoadGuard key={attempt} onRetry={() => {
            saver.current.resetBaseline()
            setAttempt((a) => a + 1)
          }}>
          <Suspense fallback={<div className="notes-drawing-msg">Loading drawing editor…</div>}>
            <Canvas initialData={initialData} onChange={handleCanvasChange} />
          </Suspense>
        </LoadGuard>
      </div>
    </section>
  )
}
