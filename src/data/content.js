// ─────────────────────────────────────────────────────────────────────────
//  All editable content lives here. Change these values and the page updates.
//  Anything wrapped in [brackets] is a placeholder for you to fill in — those
//  render visibly dimmed on the page so you can spot what's still a draft.
// ─────────────────────────────────────────────────────────────────────────

export const identity = {
  name: 'Debajyoti Sarkar',
  wordmark: 'DS',
  role: 'Systems integration & software architecture',
  location: 'Kolkata, IN',
  // Shown in the command-bar status chip. Flip to false if you aren't taking work.
  available: true,
  availableLabel: 'Open to the right problems',
}

// Top-bar navigation. Each `to` must match a section id below.
export const nav = [
  { label: 'Capabilities', to: 'capabilities' },
  { label: 'Architecture', to: 'architecture' },
  { label: 'Work', to: 'work' },
  { label: 'About', to: 'about' },
  { label: 'Contact', to: 'contact' },
]

export const hero = {
  kicker: 'Industrial connectivity, integration, architecture',
  headline: 'I make machines talk to software.',
  sub: "I'm the person you call once the machines are sorted and now they have to connect, cooperate, and make sense. I wire the floor to the stack, and design the software architecture that keeps it standing as it grows.",
  primary: { label: 'See how I work', to: 'architecture' },
  secondary: { label: 'Start a conversation', to: 'contact' },
}

// The hero signal path. Left/top = machines (physical/OT, cool instruments),
// middle = your edge, right/bottom = software (digital/IT) and the people it serves.
export const graph = {
  machines: [
    { id: 'plc', label: 'PLC', protocol: 'Modbus' },
    { id: 'sensor', label: 'Sensor', protocol: 'OPC UA' },
    { id: 'drive', label: 'Drive', protocol: 'EtherNet/IP' },
  ],
  bridge: { id: 'edge', label: 'Edge gateway', protocol: 'normalize, buffer' },
  software: [
    { id: 'api', label: 'Services', protocol: 'MQTT' },
    { id: 'db', label: 'Historian', protocol: 'SQL' },
    { id: 'ui', label: 'Dashboards', protocol: 'REST' },
  ],
}

export const capabilities = [
  {
    id: 'connectivity',
    title: 'Industrial connectivity',
    body: 'Getting machines onto the network (PLCs, drives, meters, legacy controllers), and keeping the link stable when the floor is anything but.',
    tags: ['Modbus TCP/RTU', 'OPC UA', 'EtherNet/IP', 'MQTT', 'Serial'],
  },
  {
    id: 'integration',
    title: 'Systems integration',
    body: "Making separate systems behave like one. Edge gateways, brokers, protocol translation: the glue that nobody sees until it's missing.",
    tags: ['Edge gateways', 'Message brokers', 'Protocol bridging', 'APIs'],
  },
  {
    id: 'architecture',
    title: 'Software architecture',
    body: 'Designing the backbone: services, data models, and the structure that survives contact with real-world scale and messy inputs.',
    tags: ['Event-driven', 'Services', 'Data modeling', 'Reliability'],
  },
  {
    id: 'data',
    title: 'Data & dashboards',
    body: 'Turning raw tags into something a human can act on: historians, pipelines, real-time views, alerts that mean something.',
    tags: ['Time-series', 'Pipelines', 'Dashboards', 'Alerting'],
  },
]

// Floor → cloud. Top of the list is closest to the machine; bottom is the human.
export const layers = [
  {
    id: 'field',
    name: 'Field devices',
    side: 'ot',
    note: 'Where reality happens: PLCs, sensors, drives, meters. Every one speaks its own dialect.',
    tags: ['PLCs', 'Sensors', 'Drives', 'Meters'],
  },
  {
    id: 'edge',
    name: 'Edge',
    side: 'ot',
    note: 'The translator. Polls devices, normalizes tags, buffers through outages, and speaks modern protocols upward.',
    tags: ['Gateways', 'Protocol translation', 'Store-and-forward'],
  },
  {
    id: 'transport',
    name: 'Transport',
    side: 'bridge',
    note: 'The handshake between two worlds. Lightweight, ordered, secure, so nothing is lost on the way up.',
    tags: ['MQTT', 'OPC UA', 'TLS', 'Queues'],
  },
  {
    id: 'core',
    name: 'Software core',
    side: 'it',
    note: 'The brain. Services, data store, business logic: the architecture that turns streams into state.',
    tags: ['Services', 'Time-series store', 'Event bus', 'APIs'],
  },
  {
    id: 'people',
    name: 'People',
    side: 'it',
    note: 'The point of all of it. Dashboards, alerts, and decisions made in seconds instead of shifts.',
    tags: ['Dashboards', 'Alerts', 'Reports'],
  },
]

// Your "filmography" of builds. Draft entries (title starts with "[") render dimmed.
export const work = [
  {
    title: 'Blackspektro',
    kind: 'Software architecture',
    year: '2024—',
    note: '[One line on what you connect here: the machines, the stack, and the part you own.]',
    href: '#',
  },
  {
    title: '[Integration project]',
    kind: '[Role or stack]',
    year: '[Year]',
    note: '[What you connected → what it unlocked. One honest sentence.]',
    href: '#',
  },
  {
    title: '[Integration project]',
    kind: '[Role or stack]',
    year: '[Year]',
    note: '[What you connected → what it unlocked. One honest sentence.]',
    href: '#',
  },
]

export const about = {
  heading: 'The connection guy',
  paragraphs: [
    'Call it integration, call it architecture, call it wizardry. The job is the same: take things that were never meant to work together and make them inseparable.',
    "I live in the seam between hardware and software. I'm happiest with a protocol spec in one tab and a half-built service in the other, hunting the one missing handshake between a thirty-year-old controller and a system that didn't exist last year.",
    'A tech enthusiast by default. New protocol, new broker, new language: I want to know how it breaks before I trust it with a plant floor.',
  ],
  // The toolbox. Anything you actually use — reorder or edit freely.
  toolbox: [
    'OPC UA', 'Modbus', 'MQTT', 'EtherNet/IP', 'Node.js', 'Python',
    'TypeScript', 'React', 'PostgreSQL', 'TimescaleDB', 'Redis', 'Docker',
    'Kubernetes', 'Grafana', 'Ignition', 'Node-RED', 'Kafka', 'Linux',
  ],
}

export const contact = {
  heading: "Let's connect something.",
  line: 'Got machines that should be talking and a software picture that should be clearer? That is the whole job.',
  // The email is a PLACEHOLDER — drop in whatever address you want public.
  links: [
    { label: 'LinkedIn', href: 'https://www.linkedin.com/in/debajyoti-sarkar-oos/' },
    { label: 'Instagram', href: 'https://www.instagram.com/debajyotisarkar.sh/' },
    { label: 'Threads', href: 'https://www.threads.com/@debajyotisarkar.sh' },
    { label: 'Email', href: 'mailto:you@example.com' },
  ],
}
