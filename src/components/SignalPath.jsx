import { graph } from '../data/content.js'

// The hero signature: the real OT→IT signal path drawn as a Console instrument
// trail. Cool marks an instrument (a device, a reading, a protocol); amber marks
// the person the whole path serves. A diagram of a real system, not decoration.
const rows = [
  ...graph.machines.map((m) => ({ k: 'ot', name: m.label, proto: m.protocol })),
  { k: 'edge', name: graph.bridge.label, proto: graph.bridge.protocol },
  ...graph.software.map((s) => ({ k: 'ot', name: s.label, proto: s.protocol })),
  { k: 'person', name: 'People', proto: 'decisions' },
]

export function SignalPath() {
  return (
    <figure
      className="signal"
      role="img"
      aria-label="Signal path: field devices speak Modbus, OPC UA and EtherNet/IP to an edge gateway, which carries MQTT, SQL and REST up to services, a historian and dashboards, and finally to the people who act on them."
    >
      <figcaption className="signal-head">
        <span className="signal-title">Signal path</span>
        <span className="signal-tag measured">OT &rarr; IT</span>
      </figcaption>
      <ol className="signal-list">
        {rows.map((r, i) => (
          <li key={i} className="signal-row" data-k={r.k}>
            <span className="signal-dot" aria-hidden="true" />
            <span className="signal-name">{r.name}</span>
            <span className="signal-proto measured">{r.proto}</span>
          </li>
        ))}
      </ol>
    </figure>
  )
}
