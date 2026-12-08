import { lazy, Suspense, useState, useRef, useEffect, useMemo, Component } from 'react'
import { sceneFromBody } from './drawing.js'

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

export default function DrawingEditor({ draft, onChange, onBack, saving, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const confirmTimer = useRef(null)
  const saveTimer = useRef(null)
  const pending = useRef(null)
  const first = useRef(true)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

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
      clearTimeout(saveTimer.current)
      const b = pending.current && pending.current()
      if (b != null) onChangeRef.current({ body: b })
    },
    [],
  )

  function handleCanvasChange(elements, appState, files) {
    // Excalidraw fires onChange once on mount; that is not a user edit.
    if (first.current) {
      first.current = false
      return
    }
    pending.current = null
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      pending.current = null
      onChangeRef.current({ body: serializeFn(elements, appState, files, 'local') })
    }, 800)
    // Snapshot synchronously if unmounted before the timer fires.
    pending.current = () => (serializeFn ? serializeFn(elements, appState, files, 'local') : null)
  }

  function handleDelete() {
    if (confirmDelete) {
      clearTimeout(confirmTimer.current)
      clearTimeout(saveTimer.current)
      pending.current = null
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
            first.current = true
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
