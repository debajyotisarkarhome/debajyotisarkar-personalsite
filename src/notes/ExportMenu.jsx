import { useState, useRef, useEffect } from 'react'
import { api } from './api.js'
import { IconExport } from './icons.jsx'

// Export dropdown: current note / current folder / whole vault. Downloads via a
// same-origin anchor click; the auth cookie rides along on the GET.
export default function ExportMenu({ noteId, folder }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function download(sel) {
    setOpen(false)
    const a = document.createElement('a')
    a.href = api.exportUrl(sel)
    a.download = ''
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  return (
    <div className="notes-export" ref={ref}>
      <button
        className="notes-btn notes-btn-ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Export"
        aria-label="Export"
        onClick={() => setOpen((o) => !o)}
      >
        <IconExport aria-hidden="true" />
      </button>
      {open && (
        <div className="notes-menu" role="menu" aria-label="Export">
          <button role="menuitem" disabled={!noteId} onClick={() => download({ scope: 'note', note: noteId })}>
            Current note
          </button>
          <button
            role="menuitem"
            disabled={!folder}
            title={folder ? undefined : 'Select a folder in the tree'}
            onClick={() => download({ scope: 'folder', folder })}
          >
            Current folder{folder ? ` (/${folder})` : ''}
          </button>
          <button role="menuitem" onClick={() => download({ scope: 'vault' })}>
            Whole vault
          </button>
        </div>
      )}
    </div>
  )
}
