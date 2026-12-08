import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { api } from './api.js'
import { renderMarkdown } from './markdown.js'
import NoteList from './NoteList.jsx'
import Editor from './Editor.jsx'
import Backlinks from './Backlinks.jsx'
import { buildNoteIndex } from './resolve.js'

const AUTOSAVE_MS = 800

export default function NotesApp({ onLogout }) {
  const [notes, setNotes] = useState([])
  const [tags, setTags] = useState([])
  const [activeTag, setActiveTag] = useState(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null) // search results, or null when not searching
  const [active, setActive] = useState(null) // full note { id, title, body, backlinks }
  const [draft, setDraft] = useState({ title: '', body: '' })
  const [rev, setRev] = useState(0) // bumps when the title index changes
  const [mobileView, setMobileView] = useState('write') // 'write' | 'preview' (narrow screens)
  const [saving, setSaving] = useState(false)

  const indexRef = useRef(buildNoteIndex([])) // note index over ALL notes
  const draftRef = useRef(draft)
  const activeIdRef = useRef(null)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  const toIndexNote = (n) => ({ id: n.id, name: n.title, rel_path: `${n.title}.md`, folder: '' })
  const noteHref = useCallback((id) => `#note-${id}`, [])

  const refreshAll = useCallback(async () => {
    const [all, tg] = await Promise.all([api.listNotes(), api.tags()])
    indexRef.current = buildNoteIndex(all.map(toIndexNote))
    setTags(tg)
    setNotes(activeTag ? await api.listNotes(activeTag) : all)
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
        setResults(await api.search(query))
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
        title: draftRef.current.title,
        body: draftRef.current.body,
      })
      setActive((cur) => (cur && cur.id === id ? { ...cur, ...updated } : cur))
      indexRef.current = buildNoteIndex(
        [...indexRef.current.notes.filter((x) => x.id !== id), toIndexNote({ id, title: updated.title })],
      )
      setNotes((cur) =>
        cur.map((n) => (n.id === id ? { ...n, title: updated.title } : n)),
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
      const d = { title: n.title, body: n.body }
      draftRef.current = d
      dirtyRef.current = false
      setActive(n)
      setDraft(d)
      setMobileView('write')
    },
    [saveNow],
  )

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
    const n = await api.createNote('Untitled')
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
    setDraft({ title: '', body: '' })
    draftRef.current = { title: '', body: '' }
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
      const a = e.target.closest('a')
      if (!a) return
      if (a.dataset.tag !== undefined) {
        e.preventDefault()
        setQuery('')
        setActiveTag(a.dataset.tag)
        return
      }
      if (a.dataset.noteTitle !== undefined) {
        e.preventDefault()
        const existing = a.dataset.noteId
        if (existing) {
          openNote(existing)
        } else {
          await saveNow()
          const n = await api.createNote(a.dataset.noteTitle)
          await refreshAll()
          openNote(n.id)
        }
      }
    },
    [openNote, saveNow, refreshAll],
  )

  const previewHtml = useMemo(
    () => renderMarkdown(draft.body, {
        noteIndex: indexRef.current,
        fromPath: active ? `${draft.title}.md` : '',
        attachmentUrl: (p) => p,
        resolveNoteHref: noteHref,
      }),
    // rev changes when the title index changes, re-resolving links.
    [draft.body, rev, noteHref, active, draft.title],
  )

  const selectTag = useCallback((tag) => {
    setQuery('')
    setActiveTag((cur) => (cur === tag ? null : tag))
  }, [])

  const displayed = results !== null ? results : notes

  return (
    <div className="notes-app">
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
        onLogout={onLogout}
      />
      {active ? (
        <>
          <Editor
            draft={draft}
            onChange={onChange}
            onBlur={saveNow}
            previewHtml={previewHtml}
            onPreviewClick={onPreviewClick}
            onDelete={deleteActive}
            saving={saving}
            mobileView={mobileView}
            setMobileView={setMobileView}
          />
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
    </div>
  )
}
