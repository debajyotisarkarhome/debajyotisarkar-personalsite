import { identity } from '../data/content.js'

export function Footer() {
  const year = new Date().getFullYear()
  return (
    <footer className="foot">
      <span className="foot-mark">{identity.wordmark}</span>
      <span className="foot-note">Designed and built from scratch — no templates.</span>
      <span className="foot-year">© {year}</span>
    </footer>
  )
}
