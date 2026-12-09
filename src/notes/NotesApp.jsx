import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { api } from './api.js'
import { renderMarkdown, toggleTask } from './markdown.js'
import NoteList from './NoteList.jsx'
import FolderTree from './FolderTree.jsx'
import Editor from './Editor.jsx'
import DrawingEditor from './DrawingEditor.jsx'
import Backlinks from './Backlinks.jsx'
import ImportDialog from './ImportDialog.jsx'
import ExportMenu from './ExportMenu.jsx'
import { buildNoteIndex, buildAttachmentIndex } from './resolve.js'
import { isDrawingPath } from './drawing.js'

const AUTOSAVE_MS = 800

export default function NotesApp({ onLogout }) {
  const [notes, setNotes] = useState([])
  const [tree, setTree] = useState({ folders: [], notes: [] }) // vault tree from /api/tree
  const [tags, setTags] = useState([])
  const [activeTag, setActiveTag] = useState(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null) // search results, or null when not searching
  const [active, setActive] = useState(null) // full note { id, name, folder, rel_path, body, backlinks }
  const [draft, setDraft] = useState({ title: '', body: '', folder: '' })
  const [rev, setRev] = useState(0) // bumps when the title index changes
  const [mobileView, setMobileView] = useState('write') // 'write' | 'preview' (narrow screens)
  const [saving, setSaving] = useState(false)
  const [selectedFolder, setSelectedFolder] = useState('') // folder selected in the tree
  const [importing, setImporting] = useState(false) // import dialog open

  const indexRef = useRef(buildNoteIndex([])) // note index over ALL notes
  const attIndexRef = useRef(buildAttachmentIndex([])) // attachment index over ALL attachments
  const draftRef = useRef(draft)
  const activeIdRef = useRef(null)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  const noteHref = useCallback((id) => `#note-${id}`, [])
  // The list/search endpoints return `name`; the sidebar list renders `title`.
  const toListItem = (n) => ({ ...n, title: n.name })

  const refreshAll = useCallback(async () => {
    const [t, all, tg] = await Promise.all([api.getTree(), api.listNotes(), api.tags()])
    indexRef.current = buildNoteIndex(t.notes)
    attIndexRef.current = buildAttachmentIndex(t.attachments || [])
    setTree(t)
    setTags(tg)
    setNotes((activeTag ? await api.listNotes(activeTag) : all).map(toListItem))
    setRev((r) => r + 1)
  }, [activeTag])

  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  // Debounced server search.
  useEffect(() => {
    if (!query.trim()) {
      setResults(null)
      return
    }
    const t = setTimeout(async () => {
      try {
        setResults((await api.search(query)).map(toListItem))
      } catch {
        setResults([])
      }
    }, 250)
    return () => clearTimeout(t)
  }, [query])

  const saveNow = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const id = activeIdRef.current
    if (!id || !dirtyRef.current) return
    dirtyRef.current = false
    setSaving(true)
    try {
      const updated = await api.updateNote(id, {
        name: draftRef.current.title,
        body: draftRef.current.body,
        folder: draftRef.current.folder,
      })
      setActive((cur) => (cur && cur.id === id ? { ...cur, ...updated } : cur))
      const entry = {
        id,
        name: updated.name,
        folder: updated.folder,
        rel_path: updated.rel_path,
        updated_at: updated.updated_at,
      }
      indexRef.current = buildNoteIndex([
        ...indexRef.current.notes.filter((x) => x.id !== id),
        entry,
      ])
      setTree((cur) => ({ ...cur, notes: cur.notes.map((n) => (n.id === id ? entry : n)) }))
      setNotes((cur) =>
        cur.map((n) => (n.id === id ? { ...n, title: updated.name, rel_path: updated.rel_path } : n)),
      )
      setRev((r) => r + 1)
    } finally {
      setSaving(false)
    }
  }, [])

  const scheduleSave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(saveNow, AUTOSAVE_MS)
  }, [saveNow])

  const openNote = useCallback(
    async (id) => {
      await saveNow()
      const n = await api.getNote(id)
      activeIdRef.current = id
      const d = { title: n.name, body: n.body, folder: n.folder }
      draftRef.current = d
      dirtyRef.current = false
      setActive(n)
      setDraft(d)
      setMobileView('write')
    },
    [saveNow],
  )

  // Drawings persist directly to their own id (captured by DrawingEditor at mount),
  // independent of the active note / markdown draft.
  const savingCount = useRef(0)
  const commitDrawing = useCallback(async (id, body) => {
    savingCount.current += 1
    setSaving(true)
    try {
      await api.updateNote(id, { body })
    } catch (e) {
      console.error('drawing save failed', e)
    } finally {
      savingCount.current -= 1
      if (savingCount.current === 0) setSaving(false)
    }
  }, [])

  const onChange = useCallback(
    (patch) => {
      setDraft((d) => {
        const nd = { ...d, ...patch }
        draftRef.current = nd
        return nd
      })
      dirtyRef.current = true
      scheduleSave()
    },
    [scheduleSave],
  )

  const newNote = useCallback(async () => {
    await saveNow()
    setActiveTag(null)
    setQuery('')
    const n = await api.createNote({ name: 'Untitled', folder: '' })
    await refreshAll()
    openNote(n.id)
  }, [saveNow, refreshAll, openNote])

  const newDrawing = useCallback(async () => {
    await saveNow()
    setActiveTag(null)
    setQuery('')
    const n = await api.createNote({ name: 'Untitled', folder: '', kind: 'drawing' })
    await refreshAll()
    openNote(n.id)
  }, [saveNow, refreshAll, openNote])

  const deleteActive = useCallback(async () => {
    const id = activeIdRef.current
    if (!id) return
    if (timerRef.current) clearTimeout(timerRef.current)
    dirtyRef.current = false
    await api.deleteNote(id)
    activeIdRef.current = null
    setActive(null)
    setDraft({ title: '', body: '', folder: '' })
    draftRef.current = { title: '', body: '', folder: '' }
    await refreshAll()
  }, [refreshAll])

  // Flush a pending save when the component unmounts.
  useEffect(() => {
    return () => {
      if (dirtyRef.current) saveNow()
    }
  }, [saveNow])

  const onPreviewClick = useCallback(
    async (e) => {
      // Task-list checkbox: flip the matching source line and let the preview
      // re-render from the (now-updated) markdown. preventDefault keeps the
      // native toggle from fighting that re-render.
      const box = e.target.closest('input.task-checkbox')
      if (box) {
        e.preventDefault()
        const idx = Number(box.dataset.task)
        if (Number.isInteger(idx)) onChange({ body: toggleTask(draftRef.current.body, idx) })
        return
      }
      const a = e.target.closest('a')
      if (!a) return
      // Resolved links carry href="#note-<id>": never let the browser navigate/scroll.
      const hrefId = (a.getAttribute('href') || '').startsWith('#note-')
        ? a.getAttribute('href').slice('#note-'.length)
        : null
      if (hrefId) e.preventDefault()
      if (a.dataset.tag !== undefined) {
        e.preventDefault()
        setQuery('')
        setActiveTag(a.dataset.tag)
        return
      }
      if (a.dataset.noteTitle !== undefined) {
        e.preventDefault()
        const existing = a.dataset.noteId || hrefId
        if (existing) {
          openNote(existing)
        } else {
          await saveNow()
          const n = await api.createNote({ name: a.dataset.noteTitle, folder: active?.folder || '' })
          await refreshAll()
          openNote(n.id)
        }
      }
    },
    [openNote, saveNow, refreshAll, active, onChange],
  )

  const isDrawing = !!active && isDrawingPath(active.rel_path)

  const previewHtml = useMemo(
    () => isDrawing ? '' : renderMarkdown(draft.body, {
        noteIndex: indexRef.current,
        attachmentIndex: attIndexRef.current,
        fromPath: active ? active.rel_path : '',
        attachmentUrl: api.attachmentUrl,
        resolveNoteHref: noteHref,
      }),
    // rev changes when the tree/index changes, re-resolving links.
    [draft.body, rev, noteHref, active, isDrawing],
  )

  const selectTag = useCallback((tag) => {
    setQuery('')
    setActiveTag((cur) => (cur === tag ? null : tag))
  }, [])

  const clearActive = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    dirtyRef.current = false
    activeIdRef.current = null
    draftRef.current = { title: '', body: '', folder: '' }
    setActive(null)
    setDraft(draftRef.current)
  }, [])

  // Mobile back button: flush any pending edit, then return to the list view.
  const onBack = useCallback(async () => {
    await saveNow()
    clearActive()
  }, [saveNow, clearActive])

  // Re-sync the open note after a tree mutation (its name/folder/rel_path may have changed).
  const reloadActive = useCallback(async () => {
    const id = activeIdRef.current
    if (!id) return
    try {
      const n = await api.getNote(id)
      const d = { title: n.name, body: n.body, folder: n.folder }
      draftRef.current = d
      dirtyRef.current = false
      setActive(n)
      setDraft(d)
    } catch (e) {
      if (e.status === 404) clearActive()
      else throw e
    }
  }, [clearActive])

  // Run a tree mutation: flush pending edits first, then refresh tree + open note.
  const mutate = useCallback(
    async (fn) => {
      await saveNow()
      const r = await fn()
      await refreshAll()
      await reloadActive()
      return r
    },
    [saveNow, refreshAll, reloadActive],
  )

  const treeActions = useMemo(
    () => ({
      select: (id) => openNote(id),
      createNote: async (folder, name) => {
        const n = await mutate(() => api.createNote({ name, folder }))
        openNote(n.id)
      },
      createDrawing: async (folder, name) => {
        const n = await mutate(() => api.createNote({ name, folder, kind: 'drawing' }))
        openNote(n.id)
      },
      createFolder: (path) => mutate(() => api.createFolder(path)),
      renameNote: (id, name) =>
        mutate(async () => {
          const n = await api.getNote(id)
          await api.updateNote(id, { name, body: n.body, folder: n.folder })
        }),
      moveNote: (id, folder) =>
        mutate(async () => {
          const n = await api.getNote(id)
          await api.updateNote(id, { name: n.name, body: n.body, folder })
        }),
      deleteNote: (id) =>
        mutate(async () => {
          if (activeIdRef.current === id) clearActive()
          await api.deleteNote(id)
        }),
      renameFolder: (from, to) => mutate(() => api.renameFolder(from, to)),
      deleteFolder: (path) => mutate(() => api.deleteFolder(path)),
    }),
    [mutate, openNote, clearActive],
  )

  // Import: flush pending edits, POST, then refresh. Replace wipes the vault,
  // so drop the open note first (its pending save would target a deleted id).
  const runImport = useCallback(
    async (file, mode) => {
      await saveNow()
      const summary = await api.importVault(file, mode)
      if (mode === 'replace') clearActive()
      await refreshAll()
      await reloadActive()
      return summary
    },
    [saveNow, clearActive, refreshAll, reloadActive],
  )

  const displayed = results !== null ? results : notes

  return (
    <div className={`notes-app${active ? ' notes-app--has-note' : ''}`}>
      <NoteList
        notes={displayed}
        searching={results !== null}
        activeId={active?.id}
        onSelect={openNote}
        query={query}
        onQuery={setQuery}
        tags={tags}
        activeTag={activeTag}
        onTag={selectTag}
        onNew={newNote}
        onNewDrawing={newDrawing}
        onLogout={onLogout}
        treeSlot={<FolderTree tree={tree} activeId={active?.id} actions={treeActions} onSelectFolder={setSelectedFolder} />}
        footSlot={
          <div className="notes-foot-tools">
            <button className="notes-btn notes-btn-ghost" onClick={() => setImporting(true)}>
              Import
            </button>
            <ExportMenu noteId={active?.id} folder={selectedFolder} />
          </div>
        }
      />
      {active ? (
        <>
          {isDrawing ? (
            <DrawingEditor
              key={active.id}
              noteId={active.id}
              draft={draft}
              commitDrawing={commitDrawing}
              onDelete={deleteActive}
              onBack={onBack}
              saving={saving}
            />
          ) : (
            <Editor
              draft={draft}
              onChange={onChange}
              onBlur={saveNow}
              previewHtml={previewHtml}
              onPreviewClick={onPreviewClick}
              onDelete={deleteActive}
              onBack={onBack}
              saving={saving}
              mobileView={mobileView}
              setMobileView={setMobileView}
              noteIndex={indexRef.current}
              fromPath={active ? active.rel_path : ''}
              resolveNoteHref={noteHref}
              onOpenNote={openNote}
              onTag={selectTag}
              attachmentUrl={api.attachmentUrl}
              attachmentIndex={attIndexRef.current}
            />
          )}
          <Backlinks backlinks={active.backlinks || []} onSelect={openNote} />
        </>
      ) : (
        <div className="notes-empty">
          <p>Select a note, or create one.</p>
          <button className="notes-btn notes-btn-accent" onClick={newNote}>
            New note
          </button>
        </div>
      )}
      {importing && <ImportDialog onImport={runImport} onClose={() => setImporting(false)} />}
    </div>
  )
}
