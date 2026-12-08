import { useReveal } from '../hooks/useReveal.js'

// Shared section shell: an id to anchor the nav, a label, and a title that
// reveals on scroll. `index` is the two-digit register tag shown beside it.
export function Section({ id, index, title, children }) {
  const [ref, shown] = useReveal({ threshold: 0.12 })
  return (
    <section className="section" id={id} ref={ref}>
      <div className={`section-head ${shown ? 'in' : ''}`}>
        <span className="section-index">{index}</span>
        <h2 className="section-title">{title}</h2>
        <span className="section-rule" />
      </div>
      {children}
    </section>
  )
}
