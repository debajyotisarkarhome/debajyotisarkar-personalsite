import { useState } from 'react'
import { layers } from '../data/content.js'
import { Section } from './Section.jsx'
import { useReveal } from '../hooks/useReveal.js'

// Floor → cloud, as a layered stack. A continuous flow line runs down the
// left margin; hovering/focusing a layer brings it forward.
export function Architecture() {
  const [active, setActive] = useState(null)

  return (
    <Section id="architecture" index="ARC" title="From the floor to the cloud">
      <p className="arch-lead">
        Every integration is the same shape underneath. Reality at the bottom, people at the
        top, and a lot of careful translation in between. This is the path a single reading takes.
      </p>

      <div className="arch-stack">
        <span className="arch-flow" aria-hidden="true" />
        {layers.map((layer, i) => (
          <Layer
            key={layer.id}
            layer={layer}
            i={i}
            active={active === layer.id}
            onEnter={() => setActive(layer.id)}
            onLeave={() => setActive(null)}
          />
        ))}
      </div>
    </Section>
  )
}

function Layer({ layer, i, active, onEnter, onLeave }) {
  const [ref, shown] = useReveal({ threshold: 0.3 })
  return (
    <div
      ref={ref}
      className={`layer layer-${layer.side} ${shown ? 'in' : ''} ${active ? 'is-active' : ''}`}
      style={{ '--d': `${i * 0.06}s` }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
      tabIndex={0}
    >
      <span className="layer-node" aria-hidden="true" />
      <div className="layer-main">
        <h3 className="layer-name">{layer.name}</h3>
        <p className="layer-note">{layer.note}</p>
      </div>
      <ul className="layer-tags">
        {layer.tags.map((t) => (
          <li key={t} className="tag">{t}</li>
        ))}
      </ul>
    </div>
  )
}
