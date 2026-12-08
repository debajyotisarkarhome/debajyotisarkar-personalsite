import { contact, identity } from '../data/content.js'
import { Section } from './Section.jsx'

export function Contact() {
  return (
    <Section id="contact" index="MSG" title={contact.heading}>
      <p className="contact-line">{contact.line}</p>

      <nav className="contact-links" aria-label="Elsewhere">
        {contact.links.map((l) => (
          <a
            key={l.label}
            className="contact-link"
            href={l.href}
            target={l.href.startsWith('mailto:') ? undefined : '_blank'}
            rel="noreferrer"
          >
            <span className="contact-link-label">{l.label}</span>
            <span className="contact-link-host">
              {l.href.startsWith('mailto:') ? l.href.replace('mailto:', '') : hostOf(l.href)}
            </span>
          </a>
        ))}
      </nav>

      <p className="contact-meta">
        {identity.name} · {identity.location}
      </p>
    </Section>
  )
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
