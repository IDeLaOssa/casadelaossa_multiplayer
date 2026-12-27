// Tiro del baloncesto: ventana verde por tiempo, bandeja y mate, puntos, vuelo en arco, rebote en
// el aro y tapón. Todo es determinista: lo que no es función del mundo (n, seed) lo da quien llama.
import {
  BAD_MISS_P,
  DEF_CONE,
  DEF_FULL_DIST,
  DEF_NONE_DIST,
  DUNK_CLEAR,
  DUNK_DIST,
  DUNK_T,
  GREEN_DEEP_DIST,
  GREEN_DEEP_MS,
  GREEN_DEFENSE_CUT,
  GREEN_MID_MS,
  GREEN_MOVING_MUL,
  GREEN_NEAR_DIST,
  GREEN_NEAR_MS,
  GREEN_THREE_MS,
  LAYUP_CONTESTED_P,
  LAYUP_DIST,
  LAYUP_SPEED,
  LAYUP_T,
  NEAR_MISS_DEFENSE_CUT,
  NEAR_MISS_MS,
  NEAR_MISS_P,
  NO_TOUCH_MS,
  PLAYER_R,
  RIM,
  SHOT_IDEAL_MS,
  THREE_R,
  WIN_POINTS,
} from './config'
import { checkReset, cloneWorld, isThree } from './world'
import type { ShotInFlight, ShotKind, ShotTiming, Side, Vec, World } from './types'

export type { ShotInFlight, ShotKind, ShotTiming } from './types'

export const CONTEST_R = 90 // u entre jugadores para bandeja defendida
export const BLOCK_REACH = 2 * PLAYER_R + 30
/**
 * El tapón a un tiro en suspensión en vuelo solo vale los primeros ms desde que se suelta. Valor de
 * ajuste: la spec solo dice que tapona «si el rival está tirando cerca»; durante la carga siempre vale.
 */
export const BLOCK_WINDOW_MS = 350
/** Altura máxima del arco (u) de cada tipo de tiro. */
export const ARC_Z = 200
const ARC_Z_BY: Record<ShotKind, number> = { jump: ARC_Z, layup: 90, dunk: 130 }

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')

/** Cuánto tiempo desde que sale se puede taponar un tiro: bandeja, media trayectoria; mate, nunca (−1). */
export function blockWindow(sh: Pick<ShotInFlight, 'kind' | 'T'>): number {
  return sh.kind === 'dunk' ? -1 : sh.kind === 'layup' ? sh.T / 2 : BLOCK_WINDOW_MS
}

/** Defensa sobre el tiro de `side`, de 0 (libre) a 1 (encima). */
export function defense(w: World, side: Side): number {
  const s = w.players[side]
  const r = w.players[other(side)]
  const rx = r.x - s.x
  const ry = r.y - s.y
  const rd = Math.hypot(rx, ry)
  if (rd >= DEF_NONE_DIST) return 0
  const hx = RIM.x - s.x
  const hy = RIM.y - s.y
  const hd = Math.hypot(hx, hy)
  if (rd > 1e-9 && hd > 1e-9 && (rx * hx + ry * hy) / (rd * hd) < Math.cos(DEF_CONE) - 1e-9) return 0
  return Math.min(1, (DEF_NONE_DIST - rd) / (DEF_NONE_DIST - DEF_FULL_DIST))
}

/** Semiventana verde (ms) a `dist` u del aro, con defensa `def` y si se tiraba en movimiento. */
export function greenWindow(dist: number, def: number, moving: boolean): number {
  const base =
    dist < GREEN_NEAR_DIST ? GREEN_NEAR_MS : dist < THREE_R ? GREEN_MID_MS : dist <= GREEN_DEEP_DIST ? GREEN_THREE_MS : GREEN_DEEP_MS
  return base * (1 - GREEN_DEFENSE_CUT * def) * (moving ? GREEN_MOVING_MUL : 1)
}

/** Resultado de soltar a los `ms` con una semiventana verde `half`. */
export function shotTiming(ms: number, half: number): ShotTiming {
  const err = ms - SHOT_IDEAL_MS
  const off = Math.abs(err) - half
  if (off <= 1e-6) return 'green'
  if (off <= NEAR_MISS_MS + 1e-6) return err < 0 ? 'early' : 'late'
  return err < 0 ? 'veryEarly' : 'veryLate'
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

/** ¿Pulsar «Tirar» ahora es una bandeja o un mate (entrando al aro) o un tiro normal (null)? */
export function driveKind(w: World, side: Side): 'layup' | 'dunk' | null {
  const p = w.players[side]
  const hx = RIM.x - p.x
  const hy = RIM.y - p.y
  const d = Math.hypot(hx, hy)
  if (d >= LAYUP_DIST) return null
  const toward = d < 1e-9 ? Math.hypot(p.vx, p.vy) : (p.vx * hx + p.vy * hy) / d
  if (toward <= LAYUP_SPEED) return null
  const r = w.players[other(side)]
  return d < DUNK_DIST && Math.hypot(r.x - p.x, r.y - p.y) >= DUNK_CLEAR ? 'dunk' : 'layup'
}

/** Semilla determinista de un tiro a partir del tick y su número (mezcla entera, 32 bits). */
export function shotSeed(tick: number, n: number): number {
  let h = (Math.imul(tick | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca6b)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** Tres números en [0,1) derivados de la semilla (mulberry32): rebote (ángulo, fuerza) y si entra. */
function rand3(seed: number): [number, number, number] {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return [next(), next(), next()]
}

/** Sorteo de si entra un tiro que no es seguro, igual en los dos lados. */
export const shotRoll = (seed: number): number => rand3(seed)[2]

/** El balón sale de `side` hacia el aro; puntos según dónde está. `owner` sigue siendo `side`. */
function launch(w: World, side: Side, n: number, seed: number, shot: Pick<ShotInFlight, 'make' | 'T' | 'kind' | 'timing' | 'contest'>): World {
  const next = cloneWorld(w)
  const p = next.players[side]
  const from: Vec = { x: p.x, y: p.y }
  next.shot = { n, by: side, points: isThree(p) ? 3 : 2, from, t: 0, seed, ...shot }
  next.owner = side
  next.lastTouch = side
  p.state = 'free'
  p.stateMs = 0
  p.meterMs = 0
  next.ball = { x: from.x, y: from.y, z: 0, vx: 0, vy: 0, vz: 0 }
  return next
}

/**
 * `side` suelta su tiro en suspensión a los `ms` de pulsar. La defensa y la distancia son las del
 * momento de soltar; en verde entra siempre y el resto lo sortea la `seed`. `n` y `seed` los pone
 * quien llama (deterministas y transmitidos por red).
 */
export function releaseShot(w: World, side: Side, ms: number, n: number, seed: number): World {
  const p = w.players[side]
  const dist = Math.hypot(RIM.x - p.x, RIM.y - p.y)
  const contest = defense(w, side)
  const timing = shotTiming(ms, greenWindow(dist, contest, p.moving === true))
  const chance =
    timing === 'green' ? 1 : timing === 'early' || timing === 'late' ? NEAR_MISS_P * (1 - NEAR_MISS_DEFENSE_CUT * contest) : BAD_MISS_P
  return launch(w, side, n, seed, { make: shotRoll(seed) < chance, T: 550 + dist * 0.9, kind: 'jump', timing, contest })
}

/** Bandeja o mate: sin medidor. La bandeja defendida entra según la `seed`; el resto, siempre. */
export function releaseDrive(w: World, side: Side, kind: 'layup' | 'dunk', n: number, seed: number): World {
  const make = kind === 'dunk' || !isContested(w, side) || shotRoll(seed) < LAYUP_CONTESTED_P
  return launch(w, side, n, seed, { make, T: kind === 'dunk' ? DUNK_T : LAYUP_T, kind })
}

/** Hacia dónde rebota en el aro el tiro fallado de semilla `seed`: abanico de 220° hacia fuera del tablero (-x). */
export const reboundAngle = (seed: number): number => Math.PI + (rand3(seed)[0] - 0.5) * ((220 * Math.PI) / 180)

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
    const top = ARC_Z_BY[sh.kind ?? 'jump']
    b.z = 4 * top * u * (1 - u)
    b.vx = ((RIM.x - sh.from.x) / sh.T) * 1000
    b.vy = ((RIM.y - sh.from.y) / sh.T) * 1000
    b.vz = ((4 * top * (1 - 2 * u)) / sh.T) * 1000
    return { world: next, basket: null }
  }
  const by = sh.by
  if (sh.make) {
    next.score[by] += sh.points
    const out = checkReset(next, other(by))
    if (next.golden || out.score[by] >= WIN_POINTS) out.over = by
    return { world: out, basket: { by, points: sh.points } }
  }
  // Rebote en el aro.
  const ang = reboundAngle(sh.seed)
  const speed = 260 + rand3(sh.seed)[1] * 120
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
