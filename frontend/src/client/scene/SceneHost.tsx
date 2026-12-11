import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { DialogueSky } from '../Brand'
import { useDaypart } from '../useDaypart'
import { scene, sceneLive, useMotionEnabled } from './sceneStore'

const NebulaCanvas = lazy(() => import('./Nebula'))

/** Falls back to the CSS sky if the three.js chunk fails to load or throws. */
class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

let webgl: boolean | undefined
function supportsWebGL() {
  if (webgl === undefined) {
    try {
      const context = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')
      webgl = Boolean(context)
      context?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch {
      webgl = false
    }
  }
  return webgl
}

/**
 * Background shared by the sign-in, recovery and role home pages. It sits outside the routes, so the
 * canvas survives the jump from the login conversation to the home page and can animate across it.
 * With "reduce motion" on, the same scene is drawn once and left still; without WebGL a CSS sky is used.
 */
export function SceneHost({ active }: { active: boolean }) {
  const daypart = useDaypart()
  const animated = useMotionEnabled()
  const [lost, setLost] = useState(false)

  useEffect(() => {
    // Signed in but sent somewhere other than the role home: don't leave the core collapsed for later.
    if (!active && scene.get().mode === 'arrive') scene.setMode('home')
    if (!active || !animated) return
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      sceneLive.pointer.x = event.clientX / window.innerWidth * 2 - 1
      sceneLive.pointer.y = 1 - event.clientY / window.innerHeight * 2
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => window.removeEventListener('pointermove', move)
  }, [active, animated])

  if (!active) return null
  const live = !lost && supportsWebGL()
  const count = window.matchMedia('(pointer: coarse)').matches ? 8000 : 24000

  return <div className="lt-scene" data-daypart={daypart} data-scene={live ? (animated ? '3d' : 'still') : 'css'} aria-hidden="true">
    {live ? <SceneBoundary fallback={<DialogueSky />}>
      <Suspense fallback={<DialogueSky />}>
        <NebulaCanvas daypart={daypart} count={count} still={!animated} onLost={() => setLost(true)} />
      </Suspense>
    </SceneBoundary> : <DialogueSky />}
  </div>
}
