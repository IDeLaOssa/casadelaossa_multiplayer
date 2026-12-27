// Constantes del fútbol sala, en unidades del mundo (eje y hacia abajo).
import type { Side } from './types'

export const FIELD_W = 600
export const FIELD_H = 1000
export const GOAL_W = 180

export const PLAYER_R = 22
export const BALL_R = 10
export const KEEPER_R = 22
/** Distancia del centro del portero a su línea de gol. */
export const KEEPER_INSET = 40

export const PLAYER_SPEED = 280 // u/s
export const PLAYER_SPEED_BALL = 240 // u/s, con el balón controlado
export const PLAYER_ACCEL = 2000 // u/s²

export const BALL_MAX_SPEED = 1150 // u/s (como el disco del air hockey)
export const BALL_FRICTION_PER_S = 0.5 // la velocidad se multiplica por BALL_FRICTION_PER_S ** dt
export const WALL_E = 0.75
export const KEEPER_E = 0.6
export const KEEPER_MIN_EXIT = 350 // u/s, alejándose de su portería

// Acciones: chute con carga, regate, robo y duelo.
export const CHARGE_MS = 1000 // de 0 a carga máxima
/** Desvío máximo del chute respecto al encare al apuntar con el ratón (grados). */
export const AIM_MAX_DEG = 20
/** …y al apuntar arrastrando el botón Chutar (grados). */
export const AIM_TOUCH_MAX_DEG = 35
export const SHOT_MIN = 450 // u/s
export const SHOT_MAX = 1100 // u/s
// Efecto: el balón suelto curva con una aceleración perpendicular a su velocidad.
export const CURVE_ACCEL = 420 // u/s² con efecto 1
export const SPIN_HALF_LIFE_MS = 350
/** Por debajo de esto el efecto es cero (el que queda al decaer, o el ruido al chutar recto). */
export const SPIN_MIN = 0.02
export const NO_TOUCH_MS = 250 // tras chutar o perder el balón, no se puede volver a tomar
export const DRIBBLE_MS = 250
export const DRIBBLE_SPEED = 1.8 // × PLAYER_SPEED_BALL
export const DRIBBLE_CD_MS = 2500
export const STEAL_MS = 200
export const STEAL_REACH = 30 // u extra sobre 2·PLAYER_R
export const STEAL_CD_MS = 800
export const STUN_MS = 600 // defensor descolocado tras robar contra un regate
/** Giro máximo de la dirección de encare con el balón llevado (rad/s): 720°/s. */
export const CARRY_TURN_RATE = 4 * Math.PI

export const TICK_HZ = 60
export const SUBSTEPS = 4

export const MATCH_MS = 180_000
export const GOAL_PAUSE_MS = 1500
export const START_PAUSE_MS = 1000

/**
 * Duración del partido en ms. Es `MATCH_MS`, salvo en modo emuladores, donde la e2e
 * puede acortarla con `localStorage['fs-match-ms']` (un entero positivo).
 */
export function matchMs(): number {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return MATCH_MS
  try {
    const raw = localStorage.getItem('fs-match-ms')
    const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0
    return n > 0 ? n : MATCH_MS
  } catch {
    return MATCH_MS
  }
}

/** Cuánto se aleja el portero del centro de su línea (cada lado). */
export const KEEPER_RANGE = GOAL_W / 2 + 10
/** Entradas del historial de posiciones del balón (para el retraso de reacción del portero). */
export const BALL_HIST_MAX = 16

/** Y del centro del portero de `side` (sobre su línea de gol). */
export function keeperY(side: Side): number {
  return side === 'host' ? FIELD_H - KEEPER_INSET : KEEPER_INSET
}

/** Sensación de cada suceso (solo dibujo, ver court/juice.ts). */
export const JUICE = {
  goal: { shake: { px: 10, ms: 260 }, freezeMs: 90, vibrateMs: 40, particles: 24 },
  post: { shake: { px: 5, ms: 140 }, particles: 10 },
  steal: { freezeMs: 50, vibrateMs: 20, particles: 12 },
}

/** Entrenando en vertical: px de más bajo el marcador, para que no tape la cabeza de mi jugador. */
export const PRACTICE_HEADROOM_PX = 24
