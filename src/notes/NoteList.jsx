// Left pane: search, tag filter, new-note action, and either the folder tree
// (treeSlot, when browsing) or the flat list (search results / tag filter).
import { IconFilePlus, IconPen, IconLogout } from './icons.jsx'

export default function NoteList({
  notes,
  searching,
  activeId,
  onSelect,
  query,
  onQuery,
  tags,
  activeTag,
  onTag,
  onNew,
  onNewDrawing,
  onLogout,
  treeSlot,
  footSlot,
}) {
  return (
    <aside className="notes-sidebar">
      <div className="notes-sidebar-head">
        <span className="notes-brand">Notes</span>
        <span className="notes-sidebar-actions">
          <button className="notes-btn notes-btn-ghost" onClick={onNewDrawing} title="New drawing" aria-label="New drawing">
            <IconPen aria-hidden="true" />
            <span>Draw</span>
          </button>
          <button className="notes-btn notes-btn-accent" onClick={onNew} title="New note" aria-label="New note">
            <IconFilePlus aria-hidden="true" />
            <span>New</span>
          </button>
        </span>
      </div>

      <input
        className="notes-search"
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Search…"
        aria-label="Search notes"
      />

      {tags.length > 0 && (
        <div className="notes-tags" role="list">
          {tags.map((t) => (
            <button
              key={t}
              role="listitem"
              className={`notes-tag-chip${activeTag === t ? ' is-active' : ''}`}
              onClick={() => onTag(t)}
            >
              #{t}
            </button>
          ))}
        </div>
      )}

      {treeSlot && !searching && !activeTag ? (
        <div className="notes-list">{treeSlot}</div>
      ) : (
      <div className="notes-list">
        {notes.length === 0 && (
          <p className="notes-list-empty">{searching ? 'No matches.' : 'No notes yet.'}</p>
        )}
        {notes.map((n) => (
          <button
            key={n.id}
            className={`notes-list-item${activeId === n.id ? ' is-active' : ''}`}
            onClick={() => onSelect(n.id)}
          >
            <span className="notes-list-title">{n.title || 'Untitled'}</span>
            {n.excerpt && <span className="notes-list-excerpt">{n.excerpt}</span>}
          </button>
        ))}
      </div>
      )}

      <div className="notes-sidebar-foot">
        {footSlot}
        <button className="notes-btn notes-btn-ghost" onClick={onLogout} title="Log out" aria-label="Log out">
          <IconLogout aria-hidden="true" />
          <span>Log out</span>
        </button>
      </div>
    </aside>
  )
}
