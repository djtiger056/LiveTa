import type { Daypart } from '../useDaypart'

export type SceneLook = {
  /** Sky gradient, top to bottom. */
  sky: [string, string, string]
  /** Nebula gas colours (dark looks only). */
  nebula: [string, string, string]
  /** Colours of the glowing particles. */
  particles: [string, string, string]
  /** Cloud shadow and rim light (day look only). */
  shade: string
  rim: string
  light: boolean
}

/** Scene colours per daypart. UI colours live in dialogue.css; keep the two in the same family. */
export const scenePalette: Record<Daypart, SceneLook> = {
  dawn: {
    sky: ['#1a1033', '#2a1540', '#3b1c4a'], nebula: ['#7b6cff', '#ff7a9c', '#ffb36b'],
    particles: ['#ff7a9c', '#ffb36b', '#7b6cff'], shade: '#3b1c4a', rim: '#ffb36b', light: false,
  },
  day: {
    sky: ['#bcd9ff', '#e9ebff', '#e3ecff'], nebula: ['#bcd9ff', '#e9ebff', '#e3ecff'],
    particles: ['#ffffff', '#6cb8ff', '#5fd8dc'], shade: '#b9b4ee', rim: '#dbe6ff', light: true,
  },
  dusk: {
    sky: ['#1e0f24', '#341330', '#4a1a2c'], nebula: ['#b23a9e', '#ff5e5b', '#ff9f1c'],
    particles: ['#ff9f7a', '#ffc27a', '#e07ad0'], shade: '#4a1a2c', rim: '#ff9f1c', light: false,
  },
  night: {
    sky: ['#070a1a', '#0d1030', '#141a40'], nebula: ['#5b4bff', '#00e0c6', '#ff4fa3'],
    particles: ['#8f84ff', '#7cf2df', '#ff7fbf'], shade: '#141a40', rim: '#7cf2df', light: false,
  },
}

/** Daytime cloud colours: lit top, shaded underside, warm rim light, and the blue haze far clouds fade into. */
export const cloudColors = { top: '#ffffff', shade: '#cbc5f3', rim: '#e3ebff', haze: '#c4d6ff' }
