import { useReveal } from '../hooks/useReveal.js'

// Shared section shell: an id to anchor the nav, and a title with a hairline
// rule running off it. (`index` is accepted for compatibility but no longer
// rendered — Console opens a section with its heading, not a register tag.)
export function Section({ id, title, children }) {
  const [ref, shown] = useReveal({ threshold: 0.12 })
  return (
    <section className="section" id={id} ref={ref}>
      <div className={`section-head ${shown ? 'in' : ''}`}>
        <h2 className="section-title">{title}</h2>
        <span className="section-rule" />
      </div>
      {children}
    </section>
  )
}
