import { hero } from '../data/content.js'
import { SignalPath } from './SignalPath.jsx'

export function Hero() {
  const go = (e, to) => {
    e.preventDefault()
    const el = document.getElementById(to)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <section className="hero" id="top">
      <div className="hero-copy">
        <h1 className="hero-head">{hero.headline}</h1>
        <p className="hero-sub">{hero.sub}</p>
        <div className="hero-actions">
          <a className="btn btn-primary" href={`#${hero.primary.to}`} onClick={(e) => go(e, hero.primary.to)}>
            {hero.primary.label}
          </a>
          <a className="btn btn-ghost" href={`#${hero.secondary.to}`} onClick={(e) => go(e, hero.secondary.to)}>
            {hero.secondary.label}
          </a>
        </div>
      </div>

      <div className="hero-visual">
        <SignalPath />
      </div>
    </section>
  )
}
