import { capabilities } from '../data/content.js'
import { Section } from './Section.jsx'
import { useReveal } from '../hooks/useReveal.js'

export function Capabilities() {
  return (
    <Section id="capabilities" index="CAP" title="Where I come in">
      <div className="cap-grid">
        {capabilities.map((c, i) => (
          <CapCard key={c.id} cap={c} i={i} />
        ))}
      </div>
    </Section>
  )
}

function CapCard({ cap, i }) {
  const [ref, shown] = useReveal({ threshold: 0.2 })
  return (
    <article ref={ref} className={`cap ${shown ? 'in' : ''}`} style={{ '--d': `${i * 0.07}s` }}>
      <h3 className="cap-title">{cap.title}</h3>
      <p className="cap-body">{cap.body}</p>
      <ul className="cap-tags">
        {cap.tags.map((t) => (
          <li key={t} className="tag">{t}</li>
        ))}
      </ul>
    </article>
  )
}
