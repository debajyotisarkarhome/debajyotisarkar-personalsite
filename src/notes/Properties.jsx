import { useMemo } from 'react'
import { propertyRows } from './properties.js'

// Read-only strip of a note's frontmatter. Values are React text (auto-escaped).
export default function Properties({ body }) {
  const rows = useMemo(() => propertyRows(body), [body])
  if (!rows.length) return null
  return (
    <dl className="notes-props" aria-label="Note properties">
      {rows.map((r) => (
        <div className="notes-prop" key={r.key}>
          <dt>{r.key}</dt>
          <dd>
            {r.values.map((v, i) => (
              <span className="notes-prop-val" key={i}>
                {v}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}
