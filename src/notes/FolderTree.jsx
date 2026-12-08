import { useState, useMemo, useEffect, useRef } from 'react'
import { buildTree } from './tree.js'
import { isDrawingPath } from './drawing.js'

// Collapsible vault tree. All mutations go through the `actions` prop
// (implemented in NotesApp, which wraps the api + refresh + active-note sync):
//   createNote(folder, name)   createFolder(path)
//   renameNote(id, name)       renameFolder(from, to)
//   moveNote(id, folder)       deleteNote(id)       deleteFolder(path)
const DND = 'application/x-notes-node'

const join = (parent, name) => (parent ? `${parent}/${name}` : name)
const parentOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const baseName = (path) => path.slice(path.lastIndexOf('/') + 1)

function countContents(folder) {
  let notes = 0
  let folders = 0
  const walk = (list) => {
    for (const n of list) {
      if (n.type === 'folder') {
        folders++
        walk(n.children)
      } else notes++
    }
  }
  walk(folder.children)
  return { notes, folders }
}

function collectFolders(nodes, out = []) {
  for (const n of nodes) {
    if (n.type === 'folder') {
      out.push(n.path)
      collectFolders(n.children, out)
    }
  }
  return out
}

function findFolder(nodes, path) {
  for (const n of nodes) {
    if (n.type !== 'folder') continue
    if (n.path === path) return n
    const f = findFolder(n.children, path)
    if (f) return f
  }
  return null
}

export default function FolderTree({ tree, activeId, actions, onSelectFolder }) {
  const nodes = useMemo(() => buildTree(tree.folders, tree.notes), [tree])
  const [expanded, setExpanded] = useState(() => new Set())
  const [selected, setSelected] = useState('') // selected folder path; '' = vault root
  const [creating, setCreating] = useState(null) // { kind: 'note' | 'drawing' | 'folder', parent }
  const [renaming, setRenaming] = useState(null) // node being renamed
  const [moving, setMoving] = useState(null) // node being moved (menu open)
  const [confirmFolder, setConfirmFolder] = useState(null) // folder node awaiting delete confirm
  const [armedNote, setArmedNote] = useState(null) // note id armed for delete
  const [dropTarget, setDropTarget] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const armTimer = useRef(null)

  // Report the selected folder to the parent (Export "current folder").
  useEffect(() => {
    onSelectFolder?.(selected)
  }, [selected, onSelectFolder])

  useEffect(() => () => clearTimeout(armTimer.current), [])

  // Keep the active note visible: expand its ancestors and follow its folder.
  const activeFolder = useMemo(
    () => tree.notes.find((n) => n.id === activeId)?.folder,
    [tree, activeId],
  )
  useEffect(() => {
    if (activeFolder === undefined) return
    setSelected(activeFolder)
    if (!activeFolder) return
    setExpanded((cur) => {
      const next = new Set(cur)
      const parts = activeFolder.split('/')
      for (let i = 1; i <= parts.length; i++) next.add(parts.slice(0, i).join('/'))
      return next
    })
  }, [activeFolder, activeId])

  const run = async (fn) => {
    setError('')
    setBusy(true)
    try {
      await fn()
      return true
    } catch (e) {
      setError(
        e?.status === 409
          ? 'That name already exists here.'
          : e?.status === 400
            ? 'Invalid name or location.'
            : `Action failed${e?.status ? ` (HTTP ${e.status})` : ''}.`,
      )
      return false
    } finally {
      setBusy(false)
    }
  }

  const toggle = (path) =>
    setExpanded((cur) => {
      const next = new Set(cur)
      next.has(path) ? next.delete(path) : next.add(path)
      return next
    })

  const validName = (s) => s && !s.includes('/') && s !== '.' && s !== '..'

  const submitCreate = async (name) => {
    const clean = name.trim()
    if (!validName(clean)) return setError('Name cannot be empty or contain "/".')
    const { kind, parent } = creating
    const ok = await run(() =>
      kind === 'note'
        ? actions.createNote(parent, clean)
        : kind === 'drawing'
          ? actions.createDrawing(parent, clean)
          : actions.createFolder(join(parent, clean)),
    )
    if (ok) {
      setCreating(null)
      if (parent) setExpanded((c) => new Set(c).add(parent))
    }
  }

  const submitRename = async (name) => {
    const clean = name.trim()
    const node = renaming
    if (clean === node.name) return setRenaming(null)
    if (!validName(clean)) return setError('Name cannot be empty or contain "/".')
    const ok = await run(() =>
      node.type === 'note'
        ? actions.renameNote(node.id, clean)
        : actions.renameFolder(node.path, join(parentOf(node.path), clean)),
    )
    if (ok) setRenaming(null)
  }

  const moveNode = async (node, targetFolder) => {
    setMoving(null)
    if (node.type === 'note') {
      if (node.folder === targetFolder) return
      await run(() => actions.moveNote(node.id, targetFolder))
    } else {
      if (parentOf(node.path) === targetFolder) return
      if (targetFolder === node.path || targetFolder.startsWith(node.path + '/')) {
        return setError('Cannot move a folder into itself.')
      }
      await run(() => actions.renameFolder(node.path, join(targetFolder, node.name)))
    }
    if (targetFolder) setExpanded((c) => new Set(c).add(targetFolder))
  }

  const armNoteDelete = (id) => {
    if (armedNote === id) {
      clearTimeout(armTimer.current)
      setArmedNote(null)
      run(() => actions.deleteNote(id))
    } else {
      setArmedNote(id)
      clearTimeout(armTimer.current)
      armTimer.current = setTimeout(() => setArmedNote(null), 3000)
    }
  }

  const confirmFolderDelete = async () => {
    const f = confirmFolder
    const ok = await run(() => actions.deleteFolder(f.path))
    if (ok) {
      setConfirmFolder(null)
      if (selected === f.path || selected.startsWith(f.path + '/')) setSelected('')
    }
  }

  // ----- drag & drop -----
  const onDragStart = (e, node) => {
    e.dataTransfer.setData(DND, JSON.stringify(node.type === 'note' ? { type: 'note', id: node.id } : { type: 'folder', path: node.path }))
    e.dataTransfer.effectAllowed = 'move'
  }
  const onDragOver = (e, folderPath) => {
    if (!e.dataTransfer.types.includes(DND) || busy) return
    // Handled here: do not bubble to an ancestor drop zone (.ft-root).
    e.stopPropagation()
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dropTarget !== folderPath) setDropTarget(folderPath)
  }
  const onDrop = (e, folderPath) => {
    e.stopPropagation()
    e.preventDefault()
    setDropTarget(null)
    if (busy) return
    let payload
    try {
      payload = JSON.parse(e.dataTransfer.getData(DND))
    } catch {
      return
    }
    const node =
      payload.type === 'note'
        ? tree.notes.map((n) => ({ ...n, type: 'note' })).find((n) => n.id === payload.id)
        : findFolder(nodes, payload.path)
    if (node) moveNode(node, folderPath)
  }

  // ----- rendering -----
  const allFolders = useMemo(() => collectFolders(nodes), [nodes])

  const renderMoveMenu = (node) => {
    const targets = ['', ...allFolders].filter(
      (p) => node.type !== 'folder' || (p !== node.path && !p.startsWith(node.path + '/')),
    )
    const current = node.type === 'note' ? node.folder : parentOf(node.path)
    return (
      <select
        className="ft-move-select"
        aria-label={`Move ${node.name} to`}
        autoFocus
        value={current}
        onChange={(e) => moveNode(node, e.target.value)}
        onBlur={() => setMoving(null)}
        onKeyDown={(e) => e.key === 'Escape' && setMoving(null)}
      >
        {targets.map((p) => (
          <option key={p} value={p}>
            {p ? `/${p}` : '/ (vault root)'}
          </option>
        ))}
      </select>
    )
  }

  const rowActions = (node) => {
    const label = node.type === 'folder' ? 'folder' : 'note'
    const armed = node.type === 'note' && armedNote === node.id
    return (
      <span className="ft-actions">
        <button className="ft-act" aria-label={`Rename ${label} ${node.name}`} title="Rename" disabled={busy} onClick={() => { setError(''); setRenaming(node) }}>
          Ren
        </button>
        <button className="ft-act" aria-label={`Move ${label} ${node.name}`} title="Move to…" disabled={busy} onClick={() => { setError(''); setMoving(node) }}>
          Mv
        </button>
        <button
          className={`ft-act ft-act-danger${armed ? ' is-armed' : ''}`}
          aria-label={armed ? `Confirm delete note ${node.name}` : `Delete ${label} ${node.name}`}
          title="Delete"
          disabled={busy}
          onClick={() => {
            setError('')
            if (node.type === 'folder') setConfirmFolder(node)
            else armNoteDelete(node.id)
          }}
        >
          {armed ? 'Confirm?' : 'Del'}
        </button>
      </span>
    )
  }

  const nameCell = (node) =>
    renaming === node ? (
      <InlineInput
        initial={node.name}
        label={`Rename ${node.name}`}
        onSubmit={submitRename}
        onCancel={() => setRenaming(null)}
      />
    ) : null

  const renderNode = (node, depth) => {
    const pad = { paddingLeft: `${0.35 + depth * 0.9}rem` }
    if (node.type === 'note') {
      const active = node.id === activeId
      return (
        <li key={node.id} role="none">
          <div
            className={`ft-row ft-note${active ? ' is-active' : ''}`}
            style={pad}
            draggable={renaming !== node}
            onDragStart={(e) => onDragStart(e, node)}
          >
            {nameCell(node) || (
              <button className="ft-label" role="treeitem" aria-selected={active} onClick={() => actions.select(node.id)}>
                <span className="ft-glyph" aria-hidden="true">{isDrawingPath(node.rel_path) ? '✎' : '·'}</span>
                <span className="ft-name">{node.name || 'Untitled'}</span>
              </button>
            )}
            {renaming !== node && rowActions(node)}
          </div>
          {moving === node && <div className="ft-inline" style={pad}>{renderMoveMenu(node)}</div>}
        </li>
      )
    }
    const open = expanded.has(node.path)
    const isSel = selected === node.path
    return (
      <li key={'f:' + node.path} role="none">
        <div
          className={`ft-row ft-folder${isSel ? ' is-selected' : ''}${dropTarget === node.path ? ' is-drop' : ''}`}
          style={pad}
          draggable={renaming !== node}
          onDragStart={(e) => onDragStart(e, node)}
          onDragOver={(e) => onDragOver(e, node.path)}
          onDragLeave={() => setDropTarget((t) => (t === node.path ? null : t))}
          onDrop={(e) => onDrop(e, node.path)}
        >
          {nameCell(node) || (
            <button
              className="ft-label"
              role="treeitem"
              aria-expanded={open}
              aria-selected={isSel}
              onClick={() => {
                setSelected(node.path)
                toggle(node.path)
              }}
            >
              <span className="ft-glyph" aria-hidden="true">{open ? '▾' : '▸'}</span>
              <span className="ft-name">{node.name}</span>
              <span className="ft-count">{node.children.length}</span>
            </button>
          )}
          {renaming !== node && rowActions(node)}
        </div>
        {moving === node && <div className="ft-inline" style={pad}>{renderMoveMenu(node)}</div>}
        {confirmFolder === node && <FolderDeleteConfirm node={node} busy={busy} onConfirm={confirmFolderDelete} onCancel={() => setConfirmFolder(null)} />}
        {creating && creating.parent === node.path && open && (
          <div className="ft-inline" style={{ paddingLeft: `${0.35 + (depth + 1) * 0.9}rem` }}>
            <CreateRow creating={creating} onSubmit={submitCreate} onCancel={() => setCreating(null)} />
          </div>
        )}
        {open && (
          <ul role="group" className="ft-list">
            {node.children.map((c) => renderNode(c, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  // Creating into a collapsed/root target: show the row at the top of the tree.
  const createAtTop =
    creating && (creating.parent === '' || !expanded.has(creating.parent) || !findFolder(nodes, creating.parent))

  return (
    <div className="ft">
      <div className="ft-toolbar" role="toolbar" aria-label="Vault actions">
        <span className="ft-target" title="Target folder for new items">
          in <code>{selected ? `/${selected}` : '/'}</code>
        </span>
        <button className="notes-btn notes-btn-ghost ft-tb" disabled={busy} onClick={() => { setError(''); setCreating({ kind: 'note', parent: selected }) }}>
          + Note
        </button>
        <button className="notes-btn notes-btn-ghost ft-tb" disabled={busy} onClick={() => { setError(''); setCreating({ kind: 'drawing', parent: selected }) }}>
          + Draw
        </button>
        <button className="notes-btn notes-btn-ghost ft-tb" disabled={busy} onClick={() => { setError(''); setCreating({ kind: 'folder', parent: selected }) }}>
          + Folder
        </button>
      </div>

      {error && (
        <p className="ft-error" role="alert">
          {error}
        </p>
      )}

      <div
        className={`ft-root${dropTarget === '' ? ' is-drop' : ''}`}
        onDragOver={(e) => onDragOver(e, '')}
        onDragLeave={() => setDropTarget((t) => (t === '' ? null : t))}
        onDrop={(e) => onDrop(e, '')}
      >
        {createAtTop && (
          <div className="ft-inline">
            <CreateRow creating={creating} onSubmit={submitCreate} onCancel={() => setCreating(null)} />
          </div>
        )}
        <ul role="tree" aria-label="Vault" className="ft-list">
          {nodes.map((n) => renderNode(n, 0))}
        </ul>
        {nodes.length === 0 && !creating && <p className="notes-list-empty">Vault is empty.</p>}
      </div>
    </div>
  )
}

function CreateRow({ creating, onSubmit, onCancel }) {
  const isNote = creating.kind === 'note'
  const isDrawing = creating.kind === 'drawing'
  return (
    <InlineInput
      initial={isNote || isDrawing ? 'Untitled' : ''}
      label={`New ${creating.kind} in ${creating.parent ? '/' + creating.parent : 'vault root'}`}
      placeholder={isNote ? 'Note name' : isDrawing ? 'Drawing name' : 'Folder name'}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  )
}

function InlineInput({ initial, label, placeholder, onSubmit, onCancel }) {
  const [v, setV] = useState(initial)
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <input
      ref={ref}
      className="ft-input"
      value={v}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onSubmit(v)
        else if (e.key === 'Escape') onCancel()
      }}
      onBlur={onCancel}
    />
  )
}

function FolderDeleteConfirm({ node, busy, onConfirm, onCancel }) {
  const { notes, folders } = countContents(node)
  const cancelRef = useRef(null)
  useEffect(() => cancelRef.current?.focus(), [])
  return (
    <div className="ft-confirm" role="alertdialog" aria-label={`Confirm delete folder ${node.path}`}>
      <p>
        Delete folder <code>/{node.path}</code> and everything inside it:{' '}
        <strong>
          {notes} note{notes === 1 ? '' : 's'}
          {folders ? `, ${folders} subfolder${folders === 1 ? '' : 's'}` : ''}
        </strong>{' '}
        plus all attachments. This cannot be undone.
      </p>
      <div className="ft-confirm-btns">
        <button ref={cancelRef} className="notes-btn notes-btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="notes-btn notes-btn-danger is-armed" onClick={onConfirm} disabled={busy}>
          Delete folder
        </button>
      </div>
    </div>
  )
}
