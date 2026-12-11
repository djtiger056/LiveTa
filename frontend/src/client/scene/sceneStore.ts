import { useEffect, useSyncExternalStore } from 'react'
import { useReducedMotion } from 'framer-motion'

/** What the 3D scene behind the client pages is doing. `calm` is the quiet backdrop of the content pages. */
export type SceneMode = 'access' | 'arrive' | 'home' | 'letter' | 'calm'

type SceneState = { mode: SceneMode }

let state: SceneState = { mode: 'access' }
const listeners = new Set<() => void>()

export const scene = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  setMode(mode: SceneMode) {
    if (state.mode === mode) return
    state = { ...state, mode }
    listeners.forEach(listener => listener())
  },
}

export function useSceneMode(mode: SceneMode, enabled = true) {
  useEffect(() => {
    if (enabled) scene.setMode(mode)
  }, [mode, enabled])
}

/** Per-frame values read inside the render loop; kept outside React so they never cause re-renders. */
export const sceneLive = {
  /** Centre and radius (CSS px) of the role avatar on the home page. */
  anchor: null as { x: number; y: number; r: number } | null,
  /** Mouse position, -1..1 on both axes, y up. */
  pointer: { x: 0, y: 0 },
}

const anchorListeners = new Set<() => void>()

/** Moves the particle ring; the still (reduced-motion) scene listens so it can redraw its single frame. */
export function setAnchor(anchor: typeof sceneLive.anchor) {
  sceneLive.anchor = anchor
  anchorListeners.forEach(listener => listener())
}

export function onAnchorChange(listener: () => void) {
  anchorListeners.add(listener)
  return () => { anchorListeners.delete(listener) }
}

export function useSceneModeValue() {
  return useSyncExternalStore(scene.subscribe, () => scene.get().mode)
}

/** True when decorative motion should run, i.e. the OS does not ask for reduced motion. */
export function useMotionEnabled() {
  return !useReducedMotion()
}
