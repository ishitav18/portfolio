import { useEffect, useRef } from 'react'

const INTERACTIVE = 'a, button, [role="button"], input, textarea, select, label, summary'

// Custom mouse pointer (cloned from the reference site): an accent-colored
// arrow that follows the mouse instantly, swapping to a pointing hand over
// interactive elements. The native cursor is hidden via the .custom-cursor
// class on <html> (fine-pointer desktops only).
export default function CursorPointer() {
  const wrapRef = useRef(null)
  const arrowRef = useRef(null)
  const handRef = useRef(null)

  useEffect(() => {
    const wrap = wrapRef.current
    const mq = window.matchMedia('(min-width: 768px) and (pointer: fine)')
    let attached = false

    const onMove = (e) => {
      // A hybrid laptop reports `pointer: fine` but still emits touch pointers.
      if (e.pointerType === 'touch') return
      // Over an iframe (the framed case study) the parent document stops
      // receiving pointer events, so the arrow would sit frozen at the frame's
      // edge while the real cursor moves inside it. Hide ours instead — the
      // iframe's own document isn't under .custom-cursor, so the native cursor
      // is already showing in there.
      if (e.target instanceof Element && e.target.tagName === 'IFRAME') {
        wrap.style.opacity = '0'
        return
      }
      wrap.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      wrap.style.opacity = '1'
      const interactive = e.target instanceof Element && e.target.closest(INTERACTIVE)
      arrowRef.current.style.opacity = interactive ? '0' : '1'
      handRef.current.style.opacity = interactive ? '1' : '0'
    }
    const onLeave = () => {
      wrap.style.opacity = '0'
    }

    const attach = () => {
      if (attached) return
      attached = true
      document.documentElement.classList.add('custom-cursor')
      // pointermove, NOT mousemove. GSAP Draggable calls preventDefault() on
      // pointerdown, and per the Pointer Events spec that suppresses the
      // compatibility mouse events for the rest of the gesture — so mousemove
      // goes silent the moment a drag starts and the cursor freezes until the
      // drop. pointermove keeps firing throughout.
      window.addEventListener('pointermove', onMove, { passive: true })
      document.documentElement.addEventListener('pointerleave', onLeave)
      // Focus moving into an iframe or another window leaves the arrow stranded.
      window.addEventListener('blur', onLeave)
    }
    const detach = () => {
      if (!attached) return
      attached = false
      // Must come off together: .custom-cursor forces `cursor: none` while the
      // arrow itself is `hidden md:block`, so leaving the class on below 768px
      // would leave the window with no cursor at all.
      document.documentElement.classList.remove('custom-cursor')
      window.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('blur', onLeave)
    }

    // Re-evaluated continuously, not just at mount, so resizing across the
    // breakpoint (or plugging in a mouse) doesn't strand either state.
    // attach/detach are idempotent, so syncing on plain `resize` as well as on
    // the media-query change costs nothing and doesn't rely on `change` firing.
    const sync = () => (mq.matches ? attach() : detach())
    sync()
    mq.addEventListener('change', sync)
    window.addEventListener('resize', sync, { passive: true })
    return () => {
      mq.removeEventListener('change', sync)
      window.removeEventListener('resize', sync)
      detach()
    }
  }, [])

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[9999] hidden will-change-transform md:block"
      style={{ transform: 'translate(-100px, -100px)', opacity: 0 }}
    >
      <div ref={arrowRef} className="absolute left-0 top-0 transition-opacity duration-150">
        <svg width="22" height="26" viewBox="0 0 22 26" fill="none">
          <path
            d="M2 2L19 11.5L11.5 13.5L8 21L2 2Z"
            fill="var(--color-accent)"
            stroke="color-mix(in srgb, var(--color-accent) 75%, black)"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div ref={handRef} className="absolute left-0 top-0 transition-opacity duration-150" style={{ opacity: 0 }}>
        <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" fill="var(--color-accent)" viewBox="0 0 256 256">
          <path d="M224,104v50.93c0,46.2-36.85,84.55-83,85.06A83.71,83.71,0,0,1,80.6,215.4C58.79,192.33,34.15,136,34.15,136a16,16,0,0,1,6.53-22.23c7.66-4,17.1-.84,21.4,6.62l21,36.44a6.09,6.09,0,0,0,6,3.09l.12,0A8.19,8.19,0,0,0,96,151.74V32a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V104a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25V88a16,16,0,0,1,16.77-16c8.61.4,15.23,7.82,15.23,16.43V112a8,8,0,0,0,8.53,8,8.17,8.17,0,0,0,7.47-8.25v-7.28c0-8.61,6.62-16,15.23-16.43A16,16,0,0,1,224,104Z" />
        </svg>
      </div>
    </div>
  )
}
