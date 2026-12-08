import { graph } from '../data/content.js'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion.js'

// Node geometry in the SVG's own coordinate space (viewBox 600 x 440).
const COL_M = 86 // machines (left)
const COL_S = 514 // software (right)
const ROWS = [96, 220, 344]
const BX = 300 // bridge center x
const BY = 220 // bridge center y

const mRight = COL_M + 48 // right edge of a machine chip
const sLeft = COL_S - 48 // left edge of a software chip
const bLeft = BX - 52
const bRight = BX + 52

const machinePath = (y) => `M${mRight},${y} C200,${y} 200,${BY} ${bLeft},${BY}`
const softwarePath = (y) => `M${bRight},${BY} C404,${BY} 404,${y} ${sLeft},${y}`

// A machine/software/edge chip.
function Chip({ x, y, w, h, label, kind }) {
  return (
    <g className={`gnode gnode-${kind}`}>
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx="8" className="gchip" />
      <text x={x} y={y} className="glabel" dominantBaseline="middle" textAnchor="middle">
        {label}
      </text>
    </g>
  )
}

function EdgeLabel({ x, y, text }) {
  const w = text.length * 6.4 + 10
  return (
    <g className="gedge-label">
      <rect x={x - w / 2} y={y - 9} width={w} height={18} rx="4" className="gedge-tag" />
      <text x={x} y={y + 1} className="gproto" dominantBaseline="middle" textAnchor="middle">
        {text}
      </text>
    </g>
  )
}

export function ConnectionGraph() {
  const reduced = usePrefersReducedMotion()

  return (
    <svg
      className={`graph ${reduced ? 'is-static' : ''}`}
      viewBox="0 0 600 440"
      role="img"
      aria-label="Machines on the left connect through an edge gateway to software on the right."
    >
      <defs>
        <radialGradient id="bridgeGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(233,236,242,0.18)" />
          <stop offset="100%" stopColor="rgba(233,236,242,0)" />
        </radialGradient>
      </defs>

      {/* bridge halo */}
      <circle cx={BX} cy={BY} r="90" fill="url(#bridgeGlow)" className="gbridge-halo" />

      {/* edges: machines -> bridge (OT / amber) */}
      {graph.machines.map((m, i) => (
        <path key={`me-${m.id}`} d={machinePath(ROWS[i])} className="gline gline-ot" />
      ))}
      {/* edges: bridge -> software (IT / cyan) */}
      {graph.software.map((s, i) => (
        <path key={`se-${s.id}`} d={softwarePath(ROWS[i])} className="gline gline-it" />
      ))}

      {/* traveling data packets */}
      {!reduced &&
        graph.machines.map((m, i) => (
          <circle key={`mp-${m.id}`} r="2.6" className="gpacket gpacket-ot">
            <animateMotion dur="2.6s" repeatCount="indefinite" begin={`${i * 0.5}s`} path={machinePath(ROWS[i])} />
          </circle>
        ))}
      {!reduced &&
        graph.software.map((s, i) => (
          <circle key={`sp-${s.id}`} r="2.6" className="gpacket gpacket-it">
            <animateMotion dur="2.6s" repeatCount="indefinite" begin={`${0.3 + i * 0.5}s`} path={softwarePath(ROWS[i])} />
          </circle>
        ))}

      {/* protocol labels */}
      {graph.machines.map((m, i) => (
        <EdgeLabel key={`ml-${m.id}`} x={191} y={(ROWS[i] + BY) / 2} text={m.protocol} />
      ))}
      {graph.software.map((s, i) => (
        <EdgeLabel key={`sl-${s.id}`} x={409} y={(ROWS[i] + BY) / 2} text={s.protocol} />
      ))}

      {/* nodes */}
      {graph.machines.map((m, i) => (
        <Chip key={m.id} x={COL_M} y={ROWS[i]} w={96} h={44} label={m.label} kind="ot" />
      ))}
      {graph.software.map((s, i) => (
        <Chip key={s.id} x={COL_S} y={ROWS[i]} w={96} h={44} label={s.label} kind="it" />
      ))}
      <Chip x={BX} y={BY} w={104} h={56} label={graph.bridge.label} kind="edge" />

      {/* column captions */}
      <text x={COL_M} y="28" className="gcol gcol-ot" textAnchor="middle">
        MACHINES
      </text>
      <text x={COL_S} y="28" className="gcol gcol-it" textAnchor="middle">
        SOFTWARE
      </text>
    </svg>
  )
}
