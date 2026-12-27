// Constantes del baloncesto 1v1, en unidades del mundo. El mundo ES la pantalla:
// x crece hacia la canasta (a la derecha), y hacia abajo; sin giro por lado.

export const COURT_W = 1000
export const COURT_H = 700

/** Centro del aro y su radio. */
export const RIM = { x: 888, y: 350 }
export const RIM_R = 16
/** Tablero: segmento vertical en x = BOARD_X entre BOARD_Y0 y BOARD_Y1. */
export const BOARD_X = 914
export const BOARD_Y0 = 286
export const BOARD_Y1 = 414

/** Línea de 3: arco de radio THREE_R desde el aro, con rectas de esquina en y = CORNER_Y0 / CORNER_Y1. */
export const THREE_R = 420
export const CORNER_Y0 = 60
export const CORNER_Y1 = 640
/** Zona pintada. */
export const PAINT = { x0: 620, x1: 1000, y0: 230, y1: 470 }
/** Punto de saque. */
export const CHECK = { x: 408, y: 350 }
/** Distancia del que no saca al que saca, hacia el aro. */
export const CHECK_GAP = 120

export const PLAYER_R = 22
export const BALL_R = 12

export const PLAYER_SPEED = 280 // u/s
export const PLAYER_SPEED_BALL = 240 // u/s, con el balón controlado
export const PLAYER_ACCEL = 2000 // u/s²

export const BALL_MAX_SPEED = 1150 // u/s
export const BALL_FRICTION_PER_S = 0.5 // la velocidad se multiplica por BALL_FRICTION_PER_S ** dt
export const WALL_E = 0.75

// Acciones: crossover, robo y duelo (igual que el fútbol sala).
export const NO_TOUCH_MS = 250 // tras soltar el balón no se puede volver a tomar
export const DRIBBLE_MS = 250
export const DRIBBLE_SPEED = 1.8 // × PLAYER_SPEED_BALL
export const DRIBBLE_CD_MS = 2500
export const STEAL_MS = 200
export const STEAL_REACH = 30 // u extra sobre 2·PLAYER_R
export const STEAL_CD_MS = 800
export const STUN_MS = 600 // defensor descolocado tras robar contra un crossover
/** Giro máximo de la dirección de encare con el balón llevado (rad/s): 720°/s. */
export const CARRY_TURN_RATE = 4 * Math.PI

/** Bote visual del balón llevado: z oscila entre 0 y BOUNCE_AMP a BOUNCE_HZ (solo dibujo). */
export const BOUNCE_AMP = 18
export const BOUNCE_HZ = 3

// Tiro en suspensión por tiempo (ms de simulación).
/** El medidor se llena una vez en este tiempo; sin soltar, el tiro sale solo. */
export const SHOT_FULL_MS = 950
export const SHOT_IDEAL_MS = 620
/** Semiventana verde (ms) según la distancia al aro: < 250 u, < THREE_R, hasta 480 u, más lejos. */
export const GREEN_NEAR_MS = 70
export const GREEN_MID_MS = 50
export const GREEN_THREE_MS = 38
export const GREEN_DEEP_MS = 26
export const GREEN_NEAR_DIST = 250
export const GREEN_DEEP_DIST = 480
/** Cuánto encoge la ventana la defensa (× defensa) y tirar en movimiento. */
export const GREEN_DEFENSE_CUT = 0.6
export const GREEN_MOVING_MUL = 0.8
export const SHOT_MOVE_SPEED = 60 // u/s al pulsar: se tira en movimiento
/** Fuera del verde por como mucho tanto: «un poco» pronto o tarde. */
export const NEAR_MISS_MS = 70
export const NEAR_MISS_P = 0.45
export const NEAR_MISS_DEFENSE_CUT = 0.7
export const BAD_MISS_P = 0.08
/** Defensa 1 con el rival a ≤ DEF_FULL_DIST, 0 a ≥ DEF_NONE_DIST, solo a ±DEF_CONE de la línea al aro. */
export const DEF_FULL_DIST = 50
export const DEF_NONE_DIST = 110
export const DEF_CONE = Math.PI / 3

// Bandeja y mate.
export const LAYUP_DIST = 130
export const LAYUP_SPEED = 120 // u/s hacia el aro
export const LAYUP_T = 380
export const LAYUP_CONTESTED_P = 0.55
export const DUNK_DIST = 70
export const DUNK_CLEAR = 60 // sin rival más cerca que esto
export const DUNK_T = 300

// Finta: soltar antes de FAKE_MS.
export const FAKE_MS = 120
export const FAKE_STATE_MS = 220
export const FAKE_CD_MS = 900

/** Sensación de cada suceso (solo dibujo, ver court/juice.ts). */
export const JUICE = {
  basket: { shake: { px: 6, ms: 200 }, vibrateMs: 30, particles: 20 },
  dunk: { shake: { px: 10, ms: 260 }, freezeMs: 45, vibrateMs: 30, particles: 24 },
  block: { freezeMs: 50 },
  steal: { freezeMs: 50 },
}

export const TICK_HZ = 60
export const SUBSTEPS = 4

export const MATCH_MS = 180_000
export const WIN_POINTS = 21
export const BASKET_PAUSE_MS = 1200
export const START_PAUSE_MS = 1000

/**
 * Duración del partido en ms. Es `MATCH_MS`, salvo en modo emuladores, donde la e2e
 * puede acortarla con `localStorage['bc-match-ms']` (un entero positivo).
 */
export function matchMs(): number {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return MATCH_MS
  try {
    const raw = localStorage.getItem('bc-match-ms')
    const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0
    return n > 0 ? n : MATCH_MS
  } catch {
    return MATCH_MS
  }
}
