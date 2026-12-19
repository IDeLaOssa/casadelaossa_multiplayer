// Tiro del baloncesto: medidor de aguja, franja verde, puntos, vuelo en arco, rebote en el aro y tapón.
// Todo es determinista: lo que no es función del mundo (n, seed) lo da quien llama.
import { NO_TOUCH_MS, PLAYER_R, RIM, WIN_POINTS } from './config'
import { checkReset, cloneWorld, isThree } from './world'
import type { ShotInFlight, Side, Vec, World } from './types'

export type { ShotInFlight } from './types'

export const METER_MS = 1200 // aguja 0→1→0 (onda triangular) desde que se pulsa
export const GREEN_CENTER = 0.8
export const CONTEST_R = 90 // u entre jugadores para tiro defendido
export const BLOCK_REACH = 2 * PLAYER_R + 30
/**
 * El tapón en vuelo solo vale los primeros ms desde que se suelta. Valor de ajuste: la spec
 * solo dice que tapona «si el rival está tirando cerca»; durante la carga siempre vale.
 */
export const BLOCK_WINDOW_MS = 350
/** Altura máxima del arco (u). */
export const ARC_Z = 200

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')

/** Aguja del medidor: 0 → 1 (a METER_MS/2) → 0 (a METER_MS); luego se repite. */
export function meterValue(ms: number): number {
  const m = ((ms % METER_MS) + METER_MS) % METER_MS
  const half = METER_MS / 2
  return m <= half ? m / half : (METER_MS - m) / half
}

/** Semianchura de la franja verde según la distancia al aro y si el tiro está defendido. */
export function greenHalfWidth(dist: number, contested: boolean): number {
  let hw: number
  if (dist < 120) hw = 0.25
  else if (dist <= 480) hw = 0.14 + ((0.06 - 0.14) * (dist - 120)) / (480 - 120)
  else if (dist < 600) hw = 0.06 + ((0.04 - 0.06) * (dist - 480)) / (600 - 480)
  else hw = 0.04
  return contested ? hw * 0.5 : hw
}

/** Semilla determinista de un tiro a partir del tick y su número (mezcla entera, 32 bits). */
export function shotSeed(tick: number, n: number): number {
  let h = (Math.imul(tick | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** Dos números en [0,1) derivados de la semilla (mulberry32). */
function rand2(seed: number): [number, number] {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return [next(), next()]
}

/** Rival a menos de CONTEST_R y dentro del cono de 60° (±30°) del tirador hacia el aro. */
export function isContested(w: World, side: Side): boolean {
  const s = w.players[side]
  const r = w.players[other(side)]
  const rx = r.x - s.x
  const ry = r.y - s.y
  const rd = Math.hypot(rx, ry)
  if (rd >= CONTEST_R) return false
  const hx = RIM.x - s.x
  const hy = RIM.y - s.y
  const hd = Math.hypot(hx, hy)
  if (rd < 1e-9 || hd < 1e-9) return true
  return (rx * hx + ry * hy) / (rd * hd) >= Math.cos(Math.PI / 6)
}

/**
 * `side` suelta el tiro con la aguja en `meter` (0..1): el balón sale al aire, `owner` sigue
 * siendo `side`. Puntos y distancia según donde está al soltar; si entra o no queda decidido ya.
 * `n` y `seed` los pone quien llama (deterministas y transmitidos por red).
 */
export function releaseShot(w: World, side: Side, meter: number, n: number, seed: number): World {
  const next = cloneWorld(w)
  const p = next.players[side]
  const dist = Math.hypot(RIM.x - p.x, RIM.y - p.y)
  const make = Math.abs(meter - GREEN_CENTER) <= greenHalfWidth(dist, isContested(next, side))
  const from: Vec = { x: p.x, y: p.y }
  next.shot = { n, by: side, points: isThree(p) ? 3 : 2, make, from, t: 0, T: 550 + dist * 0.9, seed }
  next.owner = side
  next.lastTouch = side
  p.state = 'free'
  p.stateMs = 0
  p.meterMs = 0
  next.ball = { x: from.x, y: from.y, z: 0, vx: 0, vy: 0, vz: 0 }
  return next
}

/**
 * Avanza el tiro `dt` s. Al llegar al aro: si entra, suma los puntos, comprueba el final
 * (≥ WIN_POINTS o canasta de oro) y saca el rival (`checkReset`); si no, rebota en el aro:
 * balón suelto con dirección y velocidad sorteadas con la `seed`, `lastTouch` = tirador.
 */
export function advanceShot(
  w: World,
  dt: number,
): { world: World; basket: { by: Side; points: 2 | 3 } | null } {
  if (!w.shot) return { world: w, basket: null }
  const next = cloneWorld(w)
  const sh = next.shot as ShotInFlight
  sh.t += dt * 1000
  if (sh.t < sh.T) {
    const u = sh.t / sh.T
    const b = next.ball
    b.x = sh.from.x + (RIM.x - sh.from.x) * u
    b.y = sh.from.y + (RIM.y - sh.from.y) * u
    b.z = 4 * ARC_Z * u * (1 - u)
    b.vx = ((RIM.x - sh.from.x) / sh.T) * 1000
    b.vy = ((RIM.y - sh.from.y) / sh.T) * 1000
    b.vz = ((4 * ARC_Z * (1 - 2 * u)) / sh.T) * 1000
    return { world: next, basket: null }
  }
  const by = sh.by
  if (sh.make) {
    next.score[by] += sh.points
    const out = checkReset(next, other(by))
    if (next.golden || out.score[by] >= WIN_POINTS) out.over = by
    return { world: out, basket: { by, points: sh.points } }
  }
  // Rebote en el aro: abanico de 220° mirando hacia fuera del tablero (-x).
  const [r1, r2] = rand2(sh.seed)
  const ang = Math.PI + (r1 - 0.5) * ((220 * Math.PI) / 180)
  const speed = 260 + r2 * 120
  next.ball = { x: RIM.x, y: RIM.y, z: 0, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, vz: 0 }
  next.owner = null
  next.lastTouch = by
  next.noTouch[by] = NO_TOUCH_MS // el tirador no recoge su propio rebote al instante
  next.shot = null
  return { world: next, basket: null }
}

/**
 * Tapón de `blocker` (a un tiro en el aire o a una carga): el balón queda suelto, alejándose del aro desde donde estaba, sin tiro.
 * `lastTouch` = tirador, así que si lo recupera el que taponó, debe sacar (regla de sacar).
 */
export function blockShot(w: World, blocker: Side): World {
  const next = cloneWorld(w)
  const by = next.shot ? next.shot.by : other(blocker)
  // Si estaba cargando (sin soltar), se cancela la carga.
  const shooter = next.players[by]
  if (shooter.state === 'shooting') shooter.state = 'free'
  shooter.stateMs = 0
  shooter.meterMs = 0
  const b = next.ball
  let dx = b.x - RIM.x
  let dy = b.y - RIM.y
  const d = Math.hypot(dx, dy)
  if (d < 1e-9) {
    dx = -1
    dy = 0
  } else {
    dx /= d
    dy /= d
  }
  next.ball = { x: b.x, y: b.y, z: 0, vx: dx * 320, vy: dy * 320, vz: 0 }
  next.owner = null
  next.lastTouch = by
  next.noTouch[by] = NO_TOUCH_MS
  next.shot = null
  return next
}
