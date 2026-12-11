import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Daypart } from '../useDaypart'
import { cloudColors, scenePalette } from './palette'
import { onAnchorChange, scene, sceneLive } from './sceneStore'
import { cloudFragment, cloudVertex, particleFragment, particleVertex, skyFragment, skyVertex } from './shaders'

/** Pointer-downs on these never start a drag, so text stays selectable and controls keep working. */
const notDraggable = 'a, button, input, textarea, select, summary, label, dialog, p, h1, h2, blockquote, li, img, time, .lt-dlg-bubble, .lt-orbit-tag'
const { damp } = THREE.MathUtils
/** Time (seconds) the still frame is drawn at; chosen so the gas has an interesting shape. */
const stillTime = 14

function gaussian() {
  let u = 0
  while (!u) u = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random())
}

function buildGeometry(count: number) {
  const disk = new Float32Array(count * 3)
  const ring = new Float32Array(count * 3)
  const seed = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    // Galaxy: a dense bright core plus three logarithmic spiral arms that widen outward.
    const core = i % 10 < 3
    const radius = core ? Math.abs(gaussian()) * 0.55 + 0.05 : Math.pow(Math.random(), 0.8) * 4.6 + 0.4
    const arm = (i % 3) / 3 * Math.PI * 2
    const angle = core ? Math.random() * Math.PI * 2 : arm + Math.log(radius + 1) * 2.8 + gaussian() * (0.1 + radius * 0.07)
    disk.set([
      Math.cos(angle) * radius + gaussian() * 0.06,
      gaussian() * (core ? 0.28 : 0.2 * Math.exp(-radius * 0.2)),
      Math.sin(angle) * radius + gaussian() * 0.06,
    ], i * 3)

    // Radius 1 is the avatar's edge: a thick halo, a thin outer ring, then dust filling the screen.
    const band = i % 20
    const theta = Math.random() * Math.PI * 2
    const r = band < 14 ? 1.28 + Math.abs(gaussian()) * 0.12 : band < 17 ? 1.78 + gaussian() * 0.025 : 2.1 + Math.pow(Math.random(), 0.65) * 7.5
    const depth = band < 17 ? gaussian() * 0.08 : gaussian() * 2.5
    ring.set([Math.cos(theta) * r, Math.sin(theta) * r, depth], i * 3)
    seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(disk, 3))
  geometry.setAttribute('aDisk', new THREE.BufferAttribute(disk, 3))
  geometry.setAttribute('aRing', new THREE.BufferAttribute(ring, 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
  return geometry
}

/** Daytime cumulus banks: layered puffs (far to near) with a flat base and a rounded top. */
function buildClouds(banksPerLayer: number[]) {
  const layers = [
    { z: -16, span: 49 },
    { z: -9, span: 40 },
    { z: -3, span: 30 },
    { z: 3, span: 20 },
  ]
  const puffs: { x: number; y: number; z: number; size: number; top: number; layer: number; span: number }[] = []
  layers.forEach((layer, index) => {
    const distance = 10 - layer.z
    const halfHeight = distance * Math.tan(25 * Math.PI / 180)
    const unit = distance / 10
    for (let bank = 0; bank < banksPerLayer[index]; bank++) {
      const width = (6 + Math.random() * 8) * (0.6 + 0.4 * unit)
      const height = width * 0.3
      const cx = (Math.random() - 0.5) * layer.span
      const cy = -halfHeight * 0.95 + Math.pow(Math.random(), 1.4) * halfHeight * 1.25
      const members = 10 + Math.floor(Math.random() * 18)
      for (let k = 0; k < members; k++) {
        const u = THREE.MathUtils.clamp(gaussian() * width * 0.4, -width * 0.5, width * 0.5)
        const dome = Math.max(0, 1 - (u / (width * 0.5)) ** 2)
        const lift = Math.pow(Math.random(), 0.7) * dome * height
        puffs.push({
          x: cx + u, y: cy + lift * 0.9 + gaussian() * 0.05 * height, z: layer.z + (Math.random() - 0.5) * 1.2,
          size: (1.6 + Math.random() * 2.9) * (0.7 + 0.35 * unit) * (0.7 + 0.5 * dome) * (index === 3 ? 0.75 : 1),
          top: THREE.MathUtils.clamp(lift / height + (Math.random() - 0.5) * 0.2, 0, 1), layer: index / 3, span: layer.span,
        })
      }
    }
  })
  puffs.sort((a, b) => a.z - b.z)
  const base = new THREE.PlaneGeometry(1, 1)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = base.index
  geometry.setAttribute('position', base.getAttribute('position'))
  geometry.setAttribute('uv', base.getAttribute('uv'))
  const cloud = new Float32Array(puffs.length * 4)
  const seed = new Float32Array(puffs.length * 4)
  const span = new Float32Array(puffs.length)
  puffs.forEach((puff, i) => {
    cloud.set([puff.x, puff.y, puff.z, puff.size], i * 4)
    seed.set([Math.random(), Math.random(), puff.top, puff.layer], i * 4)
    span[i] = puff.span
  })
  geometry.setAttribute('aCloud', new THREE.InstancedBufferAttribute(cloud, 4))
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))
  geometry.setAttribute('aSpan', new THREE.InstancedBufferAttribute(span, 1))
  geometry.instanceCount = puffs.length
  return geometry
}

const colorUniform = () => ({ value: new THREE.Color(0, 0, 0) })

function Scene({ daypart, count, still }: { daypart: Daypart; count: number; still: boolean }) {
  const { camera, size, gl, invalidate, setDpr } = useThree()
  const look = scenePalette[daypart]

  const points = useMemo(() => {
    const material = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }, uMorph: { value: 0 }, uCollapse: { value: 0 }, uFlash: { value: 0 },
        uYaw: { value: 0 }, uPitch: { value: 0 }, uTilt: { value: 1.12 }, uRingScale: { value: 1 }, uDiskScale: { value: 1 },
        uSize: { value: 2.2 }, uPixelRatio: { value: 1 }, uOpacity: { value: 0 }, uLight: { value: 0 },
        uDim: { value: 0 }, uDimRect: { value: new THREE.Vector4() },
        uDiskCenter: { value: new THREE.Vector3() }, uRingCenter: { value: new THREE.Vector3() },
        uColorA: colorUniform(), uColorB: colorUniform(), uColorC: colorUniform(),
      },
    })
    const object = new THREE.Points(buildGeometry(count), material)
    object.frustumCulled = false
    object.renderOrder = 1
    return object
  }, [count])

  const sky = useMemo(() => {
    const material = new THREE.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, uStrength: { value: 0 }, uQuality: { value: 1 }, uLight: { value: 0 }, uStars: { value: 0 },
        uFlash: { value: 0 }, uAspect: { value: new THREE.Vector2(1, 1) }, uPointer: { value: new THREE.Vector2() },
        uA: colorUniform(), uB: colorUniform(), uC: colorUniform(),
        uSky0: colorUniform(), uSky1: colorUniform(), uSky2: colorUniform(), uShade: colorUniform(), uRim: colorUniform(),
      },
    })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
    mesh.frustumCulled = false
    mesh.renderOrder = -1
    return mesh
  }, [])

  const clouds = useMemo(() => {
    const banks = count < 6000 ? [3, 3, 2, 2] : [7, 6, 5, 3]
    const material = new THREE.ShaderMaterial({
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, uOpacity: { value: 0 },
        uTop: { value: new THREE.Color(cloudColors.top) }, uShade: { value: new THREE.Color(cloudColors.shade) },
        uRim: { value: new THREE.Color(cloudColors.rim) }, uHaze: { value: new THREE.Color(cloudColors.haze) },
      },
    })
    const mesh = new THREE.Mesh(buildClouds(banks), material)
    mesh.frustumCulled = false
    mesh.visible = false
    mesh.renderOrder = 0
    return mesh
  }, [count])

  useEffect(() => () => {
    points.geometry.dispose()
    points.material.dispose()
  }, [points])
  useEffect(() => () => {
    clouds.geometry.dispose()
    clouds.material.dispose()
  }, [clouds])
  useEffect(() => () => {
    sky.geometry.dispose()
    sky.material.dispose()
  }, [sky])

  const live = useRef({
    time: 0, morph: 0, collapse: 0, flash: 0, opacity: 0, yaw: 0, pitch: 0, yawVel: 0, pitchVel: 0, light: 0, stars: 0, calm: 0,
    dragging: false, frames: 0, elapsed: 0, tier: 0, primed: false, blendLight: false,
  })
  const targets = useMemo(() => ({
    nebula: look.nebula.map(color => new THREE.Color(color)),
    particles: look.particles.map(color => new THREE.Color(color)),
    sky: look.sky.map(color => new THREE.Color(color)),
    shade: new THREE.Color(look.shade),
    rim: new THREE.Color(look.rim),
  }), [look])
  const scratch = useMemo(() => ({ ray: new THREE.Vector3(), disk: new THREE.Vector3(), ring: new THREE.Vector3() }), [])

  // Where the sign-in poster text sits (screen fractions, y up); particles fade out behind it.
  const dim = useRef(new THREE.Vector4())
  useEffect(() => {
    const measure = () => {
      const poster = document.querySelector('.lt-dlg-poster')
      const kicker = document.querySelector('.lt-dlg-kicker')
      const note = document.querySelector('.lt-dlg-poster-note')
      if (!poster || !kicker || !note || poster.getBoundingClientRect().width < 10) {
        dim.current.set(0, 0, 0, 0)
      } else {
        const box = poster.getBoundingClientRect()
        dim.current.set(box.left / size.width, 1 - note.getBoundingClientRect().bottom / size.height, box.right / size.width,
          1 - kicker.getBoundingClientRect().top / size.height)
      }
      if (still) invalidate()
    }
    measure()
    const later = window.setTimeout(measure, 500)
    window.addEventListener('resize', measure)
    return () => {
      window.clearTimeout(later)
      window.removeEventListener('resize', measure)
    }
  }, [size.width, size.height, daypart, still, invalidate])

  // The still scene draws on demand: once at start and again whenever something it shows changes.
  useEffect(() => {
    if (!still) return
    const redraw = () => invalidate()
    redraw()
    const stops = [scene.subscribe(redraw), onAnchorChange(redraw)]
    return () => stops.forEach(stop => stop())
  }, [still, invalidate, daypart, size.width, size.height, count])

  // Drag on empty background to spin the nebula; it keeps turning a little after release.
  useEffect(() => {
    if (still) return
    const state = live.current
    let last: { x: number; y: number; t: number } | null = null
    const down = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (event.pointerType !== 'mouse' || event.button !== 0 || !target?.closest('.lt-dialogue') || target.closest(notDraggable)) return
      event.preventDefault()
      last = { x: event.clientX, y: event.clientY, t: event.timeStamp }
      state.dragging = true
      document.documentElement.classList.add('lt-scene-grabbing')
    }
    const move = (event: PointerEvent) => {
      if (!last) return
      const dt = Math.max((event.timeStamp - last.t) / 1000, 0.008)
      const dx = (event.clientX - last.x) * 0.006
      const dy = (event.clientY - last.y) * 0.004
      state.yaw += dx
      state.pitch = THREE.MathUtils.clamp(state.pitch + dy, -0.6, 0.6)
      state.yawVel = state.yawVel * 0.5 + dx / dt * 0.5
      state.pitchVel = state.pitchVel * 0.5 + dy / dt * 0.5
      last = { x: event.clientX, y: event.clientY, t: event.timeStamp }
    }
    const up = () => {
      if (!last) return
      last = null
      state.dragging = false
      document.documentElement.classList.remove('lt-scene-grabbing')
    }
    window.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      document.documentElement.classList.remove('lt-scene-grabbing')
    }
  }, [still])

  /** Point on the z = 0 plane under a viewport pixel. */
  function toWorld(x: number, y: number, out: THREE.Vector3) {
    const ray = scratch.ray.set(x / size.width * 2 - 1, 1 - y / size.height * 2, 0.5).unproject(camera).sub(camera.position).normalize()
    return out.copy(camera.position).addScaledVector(ray, -camera.position.z / ray.z)
  }

  useFrame((_, delta) => {
    // Still scene: a huge step makes every damped value land on its target in one frame.
    const dt = still ? 10 : Math.min(delta, 0.05)
    const s = live.current
    const mode = still && scene.get().mode === 'arrive' ? 'home' : scene.get().mode
    s.time = still ? stillTime : s.time + dt

    s.morph = damp(s.morph, mode === 'home' ? 1 : 0, 2.1, dt)
    s.collapse = damp(s.collapse, mode === 'arrive' ? 1 : 0, mode === 'arrive' ? 3.4 : 2.4, dt)
    const flashing = mode === 'arrive' && s.collapse > 0.75
    s.flash = damp(s.flash, flashing ? 1 : 0, flashing ? 6 : 1.5, dt)
    s.opacity = damp(s.opacity, mode === 'letter' ? 0.6 : mode === 'calm' ? 0.28 : 1, 1.4, dt)
    s.calm = damp(s.calm, mode === 'calm' ? 1 : 0, 1.4, dt)
    s.light = damp(s.light, look.light ? 1 : 0, 1.5, dt)
    s.stars = damp(s.stars, look.light ? 0 : 1, 1.5, dt)

    if (!s.dragging) {
      s.yawVel *= Math.exp(-dt * 2.2)
      s.pitchVel *= Math.exp(-dt * 3)
      s.yaw += s.yawVel * dt
      s.pitch = THREE.MathUtils.clamp(s.pitch + s.pitchVel * dt, -0.6, 0.6)
      s.pitch = damp(s.pitch, 0, 0.6, dt)
    }

    const pointer = still ? { x: 0, y: 0 } : sceneLive.pointer
    // Content pages get a gentler parallax so the backdrop never competes with reading.
    const sway = mode === 'calm' ? 0.3 : 1
    camera.position.x = damp(camera.position.x, pointer.x * 1.0 * sway, 2, dt)
    camera.position.y = damp(camera.position.y, pointer.y * 0.65 * sway, 2, dt)
    camera.position.z = damp(camera.position.z, mode === 'arrive' ? 7.4 : 10, 1.8, dt)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()

    const wide = size.width >= 1024
    const disk = mode === 'letter' ? toWorld(size.width / 2, size.height / 2, scratch.disk) :
      mode === 'calm' ? toWorld(size.width * 0.93, size.height * 0.12, scratch.disk) :
      mode === 'arrive' ? toWorld(size.width / 2, size.height * 0.38, scratch.disk) :
      wide ? toWorld(size.width * 0.26, size.height * 0.68, scratch.disk) : toWorld(size.width / 2, size.height * 0.3, scratch.disk)
    const anchor = sceneLive.anchor
    const ring = toWorld(anchor?.x ?? size.width / 2, anchor?.y ?? size.height * 0.4, scratch.ring)
    const fov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180
    const worldPerPx = 2 * Math.tan(fov / 2) * camera.position.length() / size.height
    const ringScale = (anchor?.r ?? 80) * worldPerPx

    const u = points.material.uniforms
    const k = s.primed && !still ? 1 - Math.exp(-dt * 2.5) : 1
    u.uDiskCenter.value.lerp(disk, k)
    u.uRingCenter.value.lerp(ring, k)
    u.uRingScale.value += (ringScale - u.uRingScale.value) * k
    u.uDiskScale.value = 1 - 0.4 * s.calm
    s.primed = true

    if (look.light !== s.blendLight) {
      s.blendLight = look.light
      points.material.blending = look.light ? THREE.NormalBlending : THREE.AdditiveBlending
      points.material.needsUpdate = true
    }

    const mix = 1 - Math.exp(-dt * 1.5)
    const a = sky.material.uniforms
    u.uColorA.value.lerp(targets.particles[0], mix)
    u.uColorB.value.lerp(targets.particles[1], mix)
    u.uColorC.value.lerp(targets.particles[2], mix)
    a.uA.value.lerp(targets.nebula[0], mix)
    a.uB.value.lerp(targets.nebula[1], mix)
    a.uC.value.lerp(targets.nebula[2], mix)
    a.uSky0.value.lerp(targets.sky[0], mix)
    a.uSky1.value.lerp(targets.sky[1], mix)
    a.uSky2.value.lerp(targets.sky[2], mix)
    a.uShade.value.lerp(targets.shade, mix)
    a.uRim.value.lerp(targets.rim, mix)

    u.uTime.value = s.time
    u.uMorph.value = s.morph
    u.uCollapse.value = s.collapse
    u.uFlash.value = s.flash
    u.uYaw.value = s.yaw
    u.uPitch.value = s.pitch
    u.uOpacity.value = s.opacity * (look.light ? 0.95 : 1)
    u.uLight.value = s.light
    u.uDimRect.value.copy(dim.current)
    u.uDim.value = dim.current.z > dim.current.x ? 1 : 0
    u.uSize.value = look.light ? 3.4 : 3.6
    u.uPixelRatio.value = gl.getPixelRatio()

    clouds.visible = s.light > 0.01
    clouds.material.uniforms.uTime.value = s.time
    clouds.material.uniforms.uOpacity.value = s.light * (1 - 0.45 * s.calm)

    a.uTime.value = s.time
    a.uAspect.value.set(size.width / size.height, 1)
    a.uPointer.value.set(pointer.x, pointer.y)
    a.uStrength.value = (mode === 'letter' ? 0.7 : 1) * (1 - 0.45 * s.calm) * Math.min(s.time / 1.5, 1)
    a.uFlash.value = s.flash
    a.uLight.value = s.light
    a.uStars.value = s.stars
    a.uQuality.value = s.tier >= 2 ? 0 : 1

    // Slow device: first halve the particles, then drop the second noise warp.
    if (!still && s.tier < 2) {
      s.frames++
      s.elapsed += delta
      if (s.elapsed > 2) {
        if (s.elapsed / s.frames > 0.04) {
          s.tier++
          if (s.tier === 1) {
            setDpr(1)
            points.geometry.setDrawRange(0, Math.floor(count / 2))
          }
        }
        s.frames = 0
        s.elapsed = 0
      }
    }
  })

  return <>
    <primitive object={sky} />
    <primitive object={clouds} />
    <primitive object={points} />
  </>
}

export default function NebulaCanvas({ daypart, count, still, onLost }: {
  daypart: Daypart; count: number; still: boolean; onLost: () => void
}) {
  return <Canvas className="lt-scene-canvas" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
    frameloop={still ? 'demand' : 'always'} dpr={[1, 1.5]}
    gl={{ antialias: false, alpha: false, powerPreference: 'high-performance' }}
    camera={{ fov: 50, position: [0, 0, 10], near: 0.1, far: 80 }}
    onCreated={({ gl }) => {
      gl.setClearColor(0x000000, 1)
      gl.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); onLost() })
    }}>
    <Scene daypart={daypart} count={count} still={still} />
  </Canvas>
}
