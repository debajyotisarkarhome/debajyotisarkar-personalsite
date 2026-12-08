import { about } from '../data/content.js'
import { Section } from './Section.jsx'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion.js'

export function About() {
  const reduced = usePrefersReducedMotion()
  // Duplicate the list so the marquee can loop seamlessly.
  const loop = [...about.toolbox, ...about.toolbox]

  return (
    <Section id="about" index="ABT" title={about.heading}>
      <div className="about-body">
        {about.paragraphs.map((p, i) => (
          <p key={i} className="about-para">{p}</p>
        ))}
      </div>

      <div className="toolbox" aria-label="Technologies I work with">
        <span className="toolbox-label">Toolbox</span>
        <div className="toolbox-viewport">
          <ul className={`toolbox-track ${reduced ? 'is-static' : ''}`}>
            {loop.map((t, i) => (
              <li key={i} className="toolbox-item" aria-hidden={i >= about.toolbox.length}>
                {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  )
}
