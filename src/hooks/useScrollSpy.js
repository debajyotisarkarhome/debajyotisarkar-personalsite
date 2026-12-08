import { useEffect, useState } from 'react'

// Tracks which section is currently in view so the nav can highlight it.
// Picks the section whose top is closest to (just below) the command bar.
export function useScrollSpy(ids, offset = 120) {
  const [active, setActive] = useState(ids[0])

  useEffect(() => {
    const sections = ids
      .map((id) => document.getElementById(id))
      .filter(Boolean)
    if (!sections.length) return

    const onScroll = () => {
      const line = offset + 1
      let current = sections[0].id
      for (const s of sections) {
        if (s.getBoundingClientRect().top <= line) current = s.id
      }
      // If we're at the very bottom, force the last section active.
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 2) {
        current = sections[sections.length - 1].id
      }
      setActive(current)
    }

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [ids, offset])

  return active
}
