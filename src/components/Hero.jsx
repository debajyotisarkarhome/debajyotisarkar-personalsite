import { hero } from '../data/content.js'
import { ConnectionGraph } from './ConnectionGraph.jsx'

export function Hero() {
  const go = (e, to) => {
    e.preventDefault()
    const el = document.getElementById(to)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <section className="hero" id="top">
      <div className="hero-copy">
        <p className="kicker reveal-line" style={{ '--d': '0.05s' }}>
          {hero.kicker}
        </p>
        <h1 className="hero-head reveal-line" style={{ '--d': '0.15s' }}>
          {hero.headline}
        </h1>
        <p className="hero-sub reveal-line" style={{ '--d': '0.3s' }}>
          {hero.sub}
        </p>
        <div className="hero-actions reveal-line" style={{ '--d': '0.45s' }}>
          <a className="btn btn-primary" href={`#${hero.primary.to}`} onClick={(e) => go(e, hero.primary.to)}>
            {hero.primary.label}
          </a>
          <a className="btn btn-ghost" href={`#${hero.secondary.to}`} onClick={(e) => go(e, hero.secondary.to)}>
            {hero.secondary.label}
          </a>
        </div>
      </div>

      <div className="hero-visual reveal-line" style={{ '--d': '0.5s' }}>
        <ConnectionGraph />
      </div>
    </section>
  )
}
