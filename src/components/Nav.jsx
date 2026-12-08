import { useState } from 'react'
import { identity, nav } from '../data/content.js'
import { useScrollSpy } from '../hooks/useScrollSpy.js'

const ids = nav.map((n) => n.to)

// Sticky command bar: wordmark, section nav with scroll tracking, and a live
// status chip. Collapses to a toggle menu on small screens.
export function Nav() {
  const active = useScrollSpy(ids)
  const [open, setOpen] = useState(false)

  const go = (e, to) => {
    e.preventDefault()
    setOpen(false)
    const el = document.getElementById(to)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <header className="bar">
      <a className="bar-mark" href="#top" onClick={(e) => go(e, 'top')}>
        <span className="bar-mark-glyph">{identity.wordmark}</span>
        <span className="bar-mark-role">{identity.role}</span>
      </a>

      <nav className={`bar-nav ${open ? 'is-open' : ''}`} aria-label="Sections">
        {nav.map((item) => (
          <a
            key={item.to}
            href={`#${item.to}`}
            className={`bar-link ${active === item.to ? 'is-active' : ''}`}
            onClick={(e) => go(e, item.to)}
          >
            {item.label}
          </a>
        ))}
      </nav>

      <div className="bar-status" title={identity.availableLabel}>
        <span className={`status-dot ${identity.available ? 'is-live' : ''}`} />
        <span className="status-text">
          {identity.available ? 'Available' : 'Heads-down'}
        </span>
      </div>

      <button
        className="bar-toggle"
        aria-label={open ? 'Close menu' : 'Open menu'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`bar-toggle-icon ${open ? 'is-open' : ''}`} />
      </button>
    </header>
  )
}
