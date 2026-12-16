// Constantes del air hockey, en unidades del mundo (eje y hacia abajo).
export const TABLE_W = 500
export const TABLE_H = 900
export const GOAL_W = 170

export const PUCK_R = 18
export const MALLET_R = 34

export const PUCK_MAX_SPEED = 1500 // u/s
export const MALLET_MAX_SPEED = 2200 // u/s

export const FRICTION_PER_S = 0.6 // la velocidad se multiplica por FRICTION_PER_S ** dt
export const WALL_E = 0.9
export const MALLET_E = 0.95

export const TICK_HZ = 60
export const SUBSTEPS = 4

export const WIN_GOALS = 7

/**
 * Goles para ganar. Es `WIN_GOALS`, salvo en modo emuladores, donde la e2e
 * puede bajarlo con `localStorage['ah-win-goals']` (un entero positivo).
 */
export function winGoals(): number {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return WIN_GOALS
  try {
    const raw = localStorage.getItem('ah-win-goals')
    const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0
    return n > 0 ? n : WIN_GOALS
  } catch {
    return WIN_GOALS
  }
}

export const GOAL_PAUSE_MS = 1000
export const START_PAUSE_MS = 1000
