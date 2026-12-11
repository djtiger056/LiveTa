import { useEffect, useRef, type RefObject } from 'react'
import { useSpring } from 'framer-motion'
import { sceneLive } from './scene/sceneStore'

const finePointer = () => window.matchMedia('(pointer: fine)').matches

/**
 * Writes the eased mouse position to `--px` / `--py` (-1..1) on the element, so CSS can move layers at
 * different depths. Does nothing on touch screens or when motion is off.
 */
export function usePointerParallax(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const element = ref.current
    if (!element || !enabled || !finePointer()) return
    let x = 0
    let y = 0
    let frame = 0
    const tick = () => {
      const { pointer } = sceneLive
      const nextX = x + (pointer.x - x) * 0.08
      const nextY = y + (pointer.y - y) * 0.08
      if (Math.abs(nextX - x) + Math.abs(nextY - y) > 0.0004) {
        x = nextX
        y = nextY
        element.style.setProperty('--px', x.toFixed(4))
        element.style.setProperty('--py', y.toFixed(4))
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      element.style.removeProperty('--px')
      element.style.removeProperty('--py')
    }
  }, [ref, enabled])
}

/** Pulls an element slightly toward the mouse when it comes close. Spread `style` onto a motion element. */
export function useMagnet<T extends HTMLElement>(enabled: boolean, strength = 0.28, radius = 70) {
  const ref = useRef<T>(null)
  const x = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 })
  const y = useSpring(0, { stiffness: 260, damping: 18, mass: 0.4 })

  useEffect(() => {
    if (!enabled || !finePointer()) return
    const move = (event: PointerEvent) => {
      const element = ref.current
      if (!element || event.pointerType !== 'mouse') return
      const box = element.getBoundingClientRect()
      const dx = event.clientX - (box.left + box.width / 2) + x.get()
      const dy = event.clientY - (box.top + box.height / 2) + y.get()
      const near = Math.hypot(dx, dy) < radius + Math.max(box.width, box.height) / 2
      x.set(near ? dx * strength : 0)
      y.set(near ? dy * strength : 0)
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      window.removeEventListener('pointermove', move)
      x.set(0)
      y.set(0)
    }
  }, [enabled, strength, radius, x, y])

  return { ref, style: { x, y } }
}
