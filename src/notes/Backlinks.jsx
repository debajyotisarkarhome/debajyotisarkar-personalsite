// Right pane: notes that link to the current note.
export default function Backlinks({ backlinks, onSelect }) {
  return (
    <aside className="notes-backlinks">
      <h2 className="notes-backlinks-head">Linked from</h2>
      {backlinks.length === 0 ? (
        <p className="notes-backlinks-empty">Nothing links here yet.</p>
      ) : (
        <ul className="notes-backlinks-list">
          {backlinks.map((b) => (
            <li key={b.id}>
              <button className="notes-backlink" onClick={() => onSelect(b.id)}>
                {b.title || 'Untitled'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}
