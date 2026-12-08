import { useState, useRef, useEffect } from 'react'

// Import a .zip into the vault. `onImport(file, mode)` performs the import and
// refreshes the tree; it resolves to { notes, attachments, folders, warnings }.
// REPLACE wipes the whole vault, so it needs an explicit second confirmation.
export default function ImportDialog({ onImport, onClose }) {
  const [file, setFile] = useState(null)
  const [mode, setMode] = useState('merge')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState('')
  const cancelRef = useRef(null)

  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming])

  async function run() {
    setBusy(true)
    setError('')
    setConfirming(false)
    try {
      setSummary(await onImport(file, mode))
    } catch (e) {
      setError(`Import failed${e?.status ? ` (HTTP ${e.status})` : ''}.`)
    } finally {
      setBusy(false)
    }
  }

  function start() {
    if (!file || busy) return
    if (mode === 'replace') setConfirming(true) // never fire replace without the confirm step
    else run()
  }

  return (
    <div className="notes-modal-backdrop">
      <div className="notes-modal" role="dialog" aria-modal="true" aria-label="Import vault" aria-busy={busy}>
        <h2>Import vault</h2>

        {!summary && (
          <>
            <label className="notes-field">
              <span>Zip file</span>
              <input
                type="file"
                accept=".zip,application/zip"
                disabled={busy}
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null)
                  setConfirming(false)
                }}
              />
            </label>

            <fieldset className="notes-field" disabled={busy}>
              <legend>Mode</legend>
              <label className="notes-radio">
                <input
                  type="radio"
                  name="import-mode"
                  checked={mode === 'merge'}
                  onChange={() => { setMode('merge'); setConfirming(false) }}
                />
                <span><strong>Merge</strong> add to the existing vault</span>
              </label>
              <label className="notes-radio">
                <input
                  type="radio"
                  name="import-mode"
                  checked={mode === 'replace'}
                  onChange={() => setMode('replace')}
                />
                <span><strong>Replace</strong> wipe the vault first</span>
              </label>
            </fieldset>

            {mode === 'replace' && !confirming && (
              <p className="notes-warn">
                Replace deletes everything currently in the vault. You will be asked to confirm.
              </p>
            )}

            {confirming && (
              <div className="ft-confirm" role="alertdialog" aria-label="Confirm replace import">
                <p>
                  <strong>Replace deletes everything currently in the vault</strong> (all notes,
                  folders and attachments) before importing <code>{file?.name}</code>. This cannot
                  be undone.
                </p>
                <div className="ft-confirm-btns">
                  <button ref={cancelRef} className="notes-btn notes-btn-ghost" onClick={() => setConfirming(false)}>
                    Cancel
                  </button>
                  <button className="notes-btn notes-btn-danger is-armed" onClick={run}>
                    Delete everything and import
                  </button>
                </div>
              </div>
            )}

            {busy && <p className="notes-busy" role="status">Importing… this can take a while. Don't close this page.</p>}
            {error && <p className="ft-error" role="alert">{error}</p>}

            {!confirming && (
              <div className="notes-modal-btns">
                <button className="notes-btn notes-btn-ghost" onClick={onClose} disabled={busy}>
                  Cancel
                </button>
                <button
                  className={`notes-btn ${mode === 'replace' ? 'notes-btn-danger' : 'notes-btn-accent'}`}
                  onClick={start}
                  disabled={!file || busy}
                >
                  {busy ? 'Importing…' : mode === 'replace' ? 'Replace…' : 'Import'}
                </button>
              </div>
            )}
          </>
        )}

        {summary && (
          <>
            <p role="status">
              Imported <strong>{summary.notes}</strong> notes, <strong>{summary.attachments}</strong>{' '}
              attachments, <strong>{summary.folders}</strong> folders.
            </p>
            {summary.warnings?.length > 0 && (
              <div className="notes-warnings">
                <p>{summary.warnings.length} warning{summary.warnings.length === 1 ? '' : 's'}:</p>
                <ul>
                  {summary.warnings.map((w, i) => (
                    <li key={i}>{typeof w === 'string' ? w : JSON.stringify(w)}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="notes-modal-btns">
              <button className="notes-btn notes-btn-accent" onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
