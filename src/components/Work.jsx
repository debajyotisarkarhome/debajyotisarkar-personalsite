import { work } from '../data/content.js'
import { Section } from './Section.jsx'
import { useReveal } from '../hooks/useReveal.js'

// A filmography-style index of builds — rule-separated rows, not cards.
// Draft entries (title starts with "[") render dimmed.
export function Work() {
  return (
    <Section id="work" index="WRK" title="Selected builds">
      <ol className="work-list">
        {work.map((item, i) => (
          <WorkRow key={i} item={item} i={i} />
        ))}
      </ol>
    </Section>
  )
}

function WorkRow({ item, i }) {
  const [ref, shown] = useReveal({ threshold: 0.2 })
  const draft = item.title.trim().startsWith('[')
  const isLink = item.href && item.href !== '#'
  const Tag = isLink ? 'a' : 'div'
  return (
    <li
      ref={ref}
      className={`work-row ${shown ? 'in' : ''} ${draft ? 'is-draft' : ''}`}
      style={{ '--d': `${0.07 * i}s` }}
    >
      <Tag
        className="work-link"
        {...(isLink ? { href: item.href, target: '_blank', rel: 'noreferrer' } : {})}
      >
        <span className="work-title">{item.title}</span>
        <span className="work-note">{item.note}</span>
        <span className="work-meta">
          <span className="work-kind">{item.kind}</span>
          <span className="work-year">{item.year}</span>
        </span>
      </Tag>
    </li>
  )
}
