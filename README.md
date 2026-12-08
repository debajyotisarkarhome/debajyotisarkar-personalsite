# Debajyoti Sarkar — personal site

A personal site for a systems-integration / software-architecture engineer —
*"I make machines talk to software."* React + Vite, no UI framework, no runtime
dependencies beyond React.

**Design concept: "Control surface."** A High-Performance-HMI take on a
portfolio — graphite base, rigorous structure, and color used only where it
means something: **amber = the physical / machine (OT) side, cyan = the
software / digital (IT) side**, because bridging those two is the whole job.
The hero is a live connection graph (machines → edge → software). Type is
Space Grotesk · IBM Plex Sans · IBM Plex Mono.

## Run it

```bash
npm install
npm run dev      # local dev with hot reload
npm run build    # production build → dist/
npm run preview  # serve the built dist/ locally
```

## Edit your content

**Everything you'll want to change lives in one file:** `src/data/content.js`
— your name, nav, hero copy, the connection-graph nodes/protocols,
capabilities, the floor→cloud layers, your work list, the About text, the
Toolbox tags, and your links.

Two things to fill in:
- **Your real work** — the two `[Integration project]` slots in `work`
  (anything whose title starts with `[` renders **dimmed** as a visible draft),
  plus a one-liner for Blackspektro.
- **Your email** — it's a placeholder (`mailto:you@example.com`). Drop in
  whatever address you want public; your Blackspektro work email was left off
  on purpose.

## Structure

```
src/
  data/content.js        ← edit this
  App.jsx                ← section order
  components/
    Nav.jsx              ← sticky command bar + scroll tracking + mobile menu
    Hero.jsx             ← headline + ConnectionGraph
    ConnectionGraph.jsx  ← the machines→edge→software SVG
    Section.jsx          ← shared section heading shell
    Capabilities.jsx     ← "Where I come in" grid
    Architecture.jsx     ← "From the floor to the cloud" layered stack
    Work.jsx             ← "Selected builds" index
    About.jsx            ← bio + Toolbox marquee
    Contact.jsx          ← links
    Footer.jsx
  hooks/                 ← scroll reveal, scrollspy, reduced-motion
  styles.css             ← the whole design system (tokens at the top)
```

Design tokens (colors, fonts, spacing) are CSS variables at the top of
`styles.css`. Fonts load from Google Fonts in `index.html`.

Accessibility: visible keyboard focus, layers and links are focusable, and
`prefers-reduced-motion` turns off the graph packets, marquee, and reveals.

## Deploy

`npm run build` produces a static `dist/` with relative asset paths — it runs
from any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages) or a
local file, no config needed.
