import { about } from '../data/content.js'
import { Section } from './Section.jsx'

export function About() {
  return (
    <Section id="about" title={about.heading}>
      <div className="about-body">
        {about.paragraphs.map((p, i) => (
          <p key={i} className="about-para">{p}</p>
        ))}
      </div>

      <div className="toolbox" aria-label="Technologies I work with">
        <span className="toolbox-label">Toolbox</span>
        <ul className="toolbox-track">
          {about.toolbox.map((t) => (
            <li key={t} className="toolbox-item">{t}</li>
          ))}
        </ul>
      </div>
    </Section>
  )
}
