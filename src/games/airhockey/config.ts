// Constantes del air hockey, en unidades del mundo (eje y hacia abajo).
export const TABLE_W = 500
export const TABLE_H = 900
export const GOAL_W = 170

export const PUCK_R = 18
export const MALLET_R = 34

export const PUCK_MAX_SPEED = 1150 // u/s
export const MALLET_MAX_SPEED = 2200 // u/s

export const FRICTION_PER_S = 0.6 // la velocidad se multiplica por FRICTION_PER_S ** dt
export const WALL_E = 0.9
export const MALLET_E = 0.95

export const TICK_HZ = 60
export const SUBSTEPS = 4

// ---- Peloteo que acelera ----
/** Golpes de mazo seguidos sin gol para subir un nivel. */
export const RALLY_HITS_PER_LEVEL = 6
export const RALLY_MAX_LEVEL = 4
/** Tope del contador (es lo que admite el protocolo). */
export const RALLY_MAX = 999
/** La velocidad máxima crece esta fracción por nivel. */
export const RALLY_SPEED_STEP = 0.08
/** Velocidad mínima (u/s) del disco tras un golpe: a nivel 0, y lo que suma cada nivel. */
export const HIT_PUCK_SPEED = 380
export const HIT_PUCK_SPEED_STEP = 60
/** Velocidad mínima (u/s) del mazo hacia el disco para que el contacto cuente como golpe. */
export const HIT_MIN_SPEED = 30
/** Solo un golpe de verdad (mazo a esta velocidad hacia el disco) fuerza la velocidad mínima. */
export const HIT_BOOST_MIN_SPEED = 150
/** El disco tiene que separarse esto (u) del mazo para que otro contacto sea otro golpe. */
export const CONTACT_GAP = 4

export const rallyLevel = (rally: number) => Math.min(RALLY_MAX_LEVEL, Math.floor(rally / RALLY_HITS_PER_LEVEL))
export const puckMaxSpeed = (level: number) => PUCK_MAX_SPEED * (1 + RALLY_SPEED_STEP * level)
export const minHitSpeed = (level: number) => HIT_PUCK_SPEED + HIT_PUCK_SPEED_STEP * level

// ---- Orientación ----
/** La mesa se dibuja en horizontal si la vista es más ancha que alta por más de esta proporción. */
export const LANDSCAPE_RATIO = 1.2

// ---- Mazo táctil ----
/** Con el dedo, el mazo se dibuja estos px por encima (hacia la portería rival) para no taparlo. */
export const TOUCH_LIFT_PX = 34
/** Junto al borde inferior de la mesa el desplazamiento se quita: 0 a `ZERO` px o menos, entero a `ZERO + RAMP`. */
export const TOUCH_LIFT_ZERO_PX = 16
export const TOUCH_LIFT_RAMP_PX = 68

// ---- Sensación (solo dibujo) ----
/** Un golpe es fuerte si el disco sale al menos a esta velocidad (u/s). */
export const HARD_HIT_SPEED = 800
export const JUICE = {
  hit: { vibrateMs: 12, particles: 12 },
  goal: { shake: { px: 10, ms: 90 }, vibrateMs: 40 },
}
/** Cuánto se ve «¡Más rápido!» y el destello de la banda (ms). */
export const FASTER_MS = 900
export const FLASH_MS = 200
/** Rebote en banda que se ve: rapidez mínima hacia ella (u/s) y distancia máxima a ella ya de vuelta (u). */
export const BAND_MIN_SPEED = 80
export const BAND_NEAR = PUCK_R + 30
/** Un salto mayor (u) entre dos fotogramas es un saque o una recolocación. */
export const JUMP = 150
/** Estela: separación entre sus círculos (u) y cuánto pasado se guarda (ms). */
export const TRAIL_STEP = 8
export const TRAIL_KEEP_MS = 400
/** Opacidad del rótulo mientras el disco o un mazo pasan por encima. */
export const BANNER_COVERED_ALPHA = 0.35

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
