import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const MARGIN = 8

// Accessible context menu rendered at fixed viewport coordinates and clamped on-screen.
export default function ContextMenu({ anchor, items, onClose }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ left: anchor.x, top: anchor.y })

  // Measure after mount and keep the menu fully inside the viewport.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const width = rect.width
    const vw = document.documentElement.clientWidth
    const vh = document.documentElement.clientHeight
    const avail = vh - 2 * MARGIN
    const height = Math.min(rect.height, avail)
    let left = anchor.x
    let top = anchor.y
    if (left + width > vw - MARGIN) left = vw - width - MARGIN
    if (top + height > vh - MARGIN) top = anchor.y - height
    if (top + height > vh - MARGIN) top = vh - height - MARGIN
    setPos({
      left: Math.max(MARGIN, left),
      top: Math.max(MARGIN, top),
      maxHeight: avail,
    })
  }, [anchor.x, anchor.y, items.length])

  const enabledButtons = () =>
    Array.from(ref.current?.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])') ?? [])

  // Focus the first enabled item on open.
  useEffect(() => {
    enabledButtons()[0]?.focus()
  }, [])

  // Close on outside pointer-down and Esc.
  useEffect(() => {
    const onPointerDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const activate = (item) => {
    if (item.disabled) return
    item.onSelect?.()
    onClose()
  }

  const onMenuKeyDown = (e) => {
    const list = enabledButtons()
    if (!list.length) return
    const i = list.indexOf(document.activeElement)
    let next = null
    if (e.key === 'ArrowDown') next = list[(i + 1) % list.length]
    else if (e.key === 'ArrowUp') next = list[(i - 1 + list.length) % list.length]
    else if (e.key === 'Home') next = list[0]
    else if (e.key === 'End') next = list[list.length - 1]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }

  return (
    <div
      ref={ref}
      className="notes-ctxmenu"
      role="menu"
      style={{ position: 'fixed', left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}
      onKeyDown={onMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => {
        const Icon = item.icon
        return (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            className={`notes-ctxmenu-item${item.danger ? ' is-danger' : ''}`}
            aria-disabled={item.disabled ? 'true' : undefined}
            tabIndex={-1}
            onClick={() => activate(item)}
          >
            {Icon ? <Icon /> : null}
            <span>{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}
