import { Nav } from '../components/Nav.jsx'
import { Hero } from '../components/Hero.jsx'
import { Capabilities } from '../components/Capabilities.jsx'
import { Architecture } from '../components/Architecture.jsx'
import { Work } from '../components/Work.jsx'
import { About } from '../components/About.jsx'
import { Contact } from '../components/Contact.jsx'
import { Footer } from '../components/Footer.jsx'

// The public marketing site (served at "/").
export default function Site() {
  return (
    <>
      <div className="grid-bg" aria-hidden="true" />
      <Nav />
      <main className="stage">
        <Hero />
        <Capabilities />
        <div className="band">
          <Architecture />
        </div>
        <Work />
        <About />
        <Contact />
      </main>
      <Footer />
    </>
  )
}
