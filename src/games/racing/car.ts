// Física arcade del coche: pura y determinista (mismas entradas → mismo resultado).
// La velocidad se descompone en longitudinal (morro) y lateral (deslizamiento); el
// agarre lateral depende del suelo y el freno de mano lo deja en una fracción.

import {
  ACCEL,
  BOOST_ACCEL,
  BOOST_FADE_S,
  BOOST_MAX_S,
  BOOST_MIN_CHARGE,
  BOOST_MIN_S,
  BOOST_SPEED_FACTOR,
  BRAKE,
  BUMP_MAX,
  BUMP_SEP_MAX,
  CAR_RADIUS,
  COAST_DECEL,
  CRASH_MIN_SPEED,
  DRAFT_ACCEL,
  DRAFT_CONE,
  DRAFT_FADE_S,
  DRAFT_HOLD_S,
  DRAFT_MAX_DIST,
  DRAFT_MIN_DIST,
  DRAFT_MIN_SPEED,
  DRAFT_SPEED_FACTOR,
  DRIFT_FILL_S,
  DRIFT_MIN_SLIP,
  DRIFT_MIN_SPEED,
  GRIP,
  HANDBRAKE_BRAKE,
  HANDBRAKE_GRIP,
  HANDBRAKE_RECOVERY_S,
  HANDBRAKE_STEER,
  MAX_SPEED,
  OFF_DECEL,
  OFF_MAX_SPEED,
  REVERSE_MAX,
  STEER_HIGH_SPEED_LOSS,
  STEER_RATE,
  STEER_SPEED_REF,
  SUBSTEPS,
  WALL_BOUNCE,
  WALL_SCRUB,
} from './config'
import { gridSlot, surfaceAt, type Surface, type Track, type Vec } from './track'

export { CAR_RADIUS }

/**
 * `skid` 0..1 para marcas y dibujo. Los opcionales, sin valor, son 0: `hb` freno de mano
 * «sostenido» 0..1; `charge` carga del turbo 0..1; `boost` s de turbo que quedan; `draft` s que
 * llevo en la estela del rival; `slip` rebufo en efecto 0..1; `hit` fuerza del choque en el
 * último paso (solo si ha habido).
 */
export type Car = {
  x: number
  y: number
  vx: number
  vy: number
  angle: number
  skid: number
  hb?: number
  charge?: number
  boost?: number
  draft?: number
  slip?: number
  hit?: number
}
/** throttle −1..1 (−1 frena/marcha atrás), steer −1..1 (positivo = a la derecha en pantalla). `draft`: voy en la estela del rival. */
export type CarInput = { throttle: number; steer: number; handbrake: boolean; draft?: boolean }

/** Duración (s) del turbo que da una carga (≥ BOOST_MIN_CHARGE). */
export function boostSeconds(charge: number): number {
  const f = Math.max(0, Math.min(1, (charge - BOOST_MIN_CHARGE) / (1 - BOOST_MIN_CHARGE)))
  return BOOST_MIN_S + (BOOST_MAX_S - BOOST_MIN_S) * f
}

/** ¿Voy en la estela del rival? Detrás de él, cerca, los dos deprisa y en el mismo sentido. */
export function inDraft(mine: { x: number; y: number; vx: number; vy: number }, other: { x: number; y: number; vx: number; vy: number }): boolean {
  const dx = other.x - mine.x
  const dy = other.y - mine.y
  const d = Math.hypot(dx, dy)
  if (d < DRAFT_MIN_DIST || d > DRAFT_MAX_DIST) return false
  const theirs = Math.hypot(other.vx, other.vy)
  if (theirs <= DRAFT_MIN_SPEED || Math.hypot(mine.vx, mine.vy) <= DRAFT_MIN_SPEED) return false
  if (mine.vx * other.vx + mine.vy * other.vy <= 0) return false
  return (dx * other.vx + dy * other.vy) / (d * theirs) >= Math.cos(DRAFT_CONE)
}

export function newCar(t: Track, slot: 0 | 1 | 2 | 3): Car {
  const g = gridSlot(t, slot)
  return { x: g.x, y: g.y, vx: 0, vy: 0, angle: g.angle, skid: 0, hb: 0 }
}

// --- Muros: rejilla espacial por circuito (hay miles de segmentos) ---

const CELL = 128
type Grid = Map<number, number[]>
const grids = new WeakMap<Track, Grid>()

function key(cx: number, cy: number): number {
  return cx * 100003 + cy
}

function gridOf(t: Track): Grid {
  let g = grids.get(t)
  if (g) return g
  g = new Map()
  t.walls.forEach(([a, b], idx) => {
    const x0 = Math.floor(Math.min(a.x, b.x) / CELL)
    const x1 = Math.floor(Math.max(a.x, b.x) / CELL)
    const y0 = Math.floor(Math.min(a.y, b.y) / CELL)
    const y1 = Math.floor(Math.max(a.y, b.y) / CELL)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy)
        const l = g!.get(k)
        if (l) l.push(idx)
        else g!.set(k, [idx])
      }
    }
  })
  grids.set(t, g)
  return g
}

function nearbyWalls(t: Track, x: number, y: number): number[] {
  const g = gridOf(t)
  const out = new Set<number>()
  const x0 = Math.floor((x - CAR_RADIUS) / CELL)
  const x1 = Math.floor((x + CAR_RADIUS) / CELL)
  const y0 = Math.floor((y - CAR_RADIUS) / CELL)
  const y1 = Math.floor((y + CAR_RADIUS) / CELL)
  for (let cx = x0; cx <= x1; cx++) {
    for (let cy = y0; cy <= y1; cy++) for (const i of g.get(key(cx, cy)) ?? []) out.add(i)
  }
  return [...out].sort((a, b) => a - b)
}

/** Saca el coche de los muros y le quita la velocidad que entra en ellos. Devuelve el golpe más fuerte (u/s). */
function resolveWalls(t: Track, c: Car, px: number, py: number): number {
  let impact = 0
  for (let pass = 0; pass < 3; pass++) {
    let hit = false
    for (const idx of nearbyWalls(t, c.x, c.y)) {
      const [a, b] = t.walls[idx]!
      const abx = b.x - a.x
      const aby = b.y - a.y
      const l2 = abx * abx + aby * aby || 1
      const u = Math.max(0, Math.min(1, ((c.x - a.x) * abx + (c.y - a.y) * aby) / l2))
      const qx = a.x + abx * u
      const qy = a.y + aby * u
      let dx = c.x - qx
      let dy = c.y - qy
      let d = Math.hypot(dx, dy)
      if (d >= CAR_RADIUS) continue
      if (d < 1e-6) {
        // Centro justo sobre el muro: lado por el que venía.
        const l = Math.sqrt(l2)
        let nx = -aby / l
        let ny = abx / l
        if ((px - qx) * nx + (py - qy) * ny < 0) {
          nx = -nx
          ny = -ny
        }
        dx = nx
        dy = ny
        d = 1
      }
      const nx = dx / d
      const ny = dy / d
      c.x = qx + nx * CAR_RADIUS
      c.y = qy + ny * CAR_RADIUS
      const vn = c.vx * nx + c.vy * ny
      if (vn < 0) {
        impact = Math.max(impact, -vn)
        const tx = c.vx - vn * nx
        const ty = c.vy - vn * ny
        c.vx = tx * WALL_SCRUB - vn * WALL_BOUNCE * nx
        c.vy = ty * WALL_SCRUB - vn * WALL_BOUNCE * ny
      }
      hit = true
    }
    if (!hit) break
  }
  return impact
}

function step1(c: Car, inp: CarInput, surf: Surface, dt: number, t: Track): void {
  const off = surf === 'grass'
  // Turbo y rebufo solo valen sobre la pista.
  const boost = off ? 0 : (c.boost ?? 0)
  const slip = off ? 0 : (c.slip ?? 0)
  const extra = (1 + (BOOST_SPEED_FACTOR - 1) * Math.min(1, boost / BOOST_FADE_S)) * (1 + (DRAFT_SPEED_FACTOR - 1) * slip)
  const maxSpeed = off ? OFF_MAX_SPEED : MAX_SPEED * extra

  // Freno de mano «sostenido»: sube rápido, baja en ~400 ms.
  let hb = c.hb ?? 0
  hb = inp.handbrake ? Math.min(1, hb + dt * 10) : Math.max(0, hb - dt / HANDBRAKE_RECOVERY_S)

  // Giro proporcional a la velocidad longitudinal: parado no gira; marcha atrás invierte.
  // Primero gira el morro; la velocidad no gira con él (de ahí sale el deslizamiento).
  const vlong0 = c.vx * Math.cos(c.angle) + c.vy * Math.sin(c.angle)
  const speed = Math.hypot(c.vx, c.vy)
  const k = Math.min(1, Math.abs(vlong0) / STEER_SPEED_REF)
  const fast = 1 - STEER_HIGH_SPEED_LOSS * Math.min(1, speed / MAX_SPEED)
  const steer = Math.max(-1, Math.min(1, inp.steer))
  const yaw = steer * STEER_RATE * k * fast * Math.sign(vlong0) * (1 + (HANDBRAKE_STEER - 1) * hb)
  c.angle += yaw * dt

  const fx = Math.cos(c.angle)
  const fy = Math.sin(c.angle)
  let vlong = c.vx * fx + c.vy * fy
  let vlat = -c.vx * fy + c.vy * fx

  const throttle = Math.max(-1, Math.min(1, inp.throttle))
  if (throttle > 0) {
    vlong += ACCEL * throttle * dt
  } else if (throttle < 0) {
    if (vlong > 1) vlong = Math.max(0, vlong + BRAKE * throttle * dt)
    else vlong = Math.max(-REVERSE_MAX, vlong + ACCEL * throttle * dt)
  } else {
    const dec = COAST_DECEL * dt
    vlong = Math.abs(vlong) <= dec ? 0 : vlong - Math.sign(vlong) * dec
  }
  // Empujón del turbo y del rebufo (hacia delante y sin frenar).
  if (vlong > 0 && throttle >= 0) {
    if (boost > 0) vlong += BOOST_ACCEL * dt
    if (slip > 0 && inp.draft) vlong += DRAFT_ACCEL * dt
  }
  if (vlong > maxSpeed) vlong = off ? Math.max(maxSpeed, vlong * Math.exp(-OFF_DECEL * dt)) : maxSpeed
  if (hb > 0) vlong *= Math.exp(-HANDBRAKE_BRAKE * hb * dt)

  // Agarre lateral (el freno de mano lo deja en una fracción).
  const grip = GRIP[surf] * (1 - (1 - HANDBRAKE_GRIP) * hb)
  vlat *= Math.exp(-grip * dt)

  c.vx = fx * vlong - fy * vlat
  c.vy = fy * vlong + fx * vlat

  const px = c.x
  const py = c.y
  c.x += c.vx * dt
  c.y += c.vy * dt
  const impact = resolveWalls(t, c, px, py)
  if (impact >= CRASH_MIN_SPEED) crash(c, impact)

  // Deslizamiento respecto al morro, sobre el nuevo rumbo.
  const sl = Math.abs(-c.vx * fy + c.vy * fx)
  c.skid = Math.max(hb * Math.min(1, Math.hypot(c.vx, c.vy) / 150), Math.min(1, sl / 120))
  c.hb = hb
}

/** Un choque pierde la carga y el turbo. */
function crash(c: Car, impact: number): void {
  c.charge = 0
  c.boost = 0
  c.hit = Math.max(c.hit ?? 0, impact)
}

export function stepCar(c: Car, inp: CarInput, t: Track, dt: number, hint?: number): Car {
  const n: Car = { ...c, hb: c.hb ?? 0, charge: c.charge ?? 0, boost: c.boost ?? 0, draft: c.draft ?? 0, slip: c.slip ?? 0 }
  delete n.hit
  const surf = surfaceAt(t, n, hint)
  const off = surf === 'grass'
  // Salirse pierde la carga, el turbo y la estela.
  if (off) n.charge = n.boost = n.draft = n.slip = 0
  // Al soltar el freno de mano, la carga se gasta: turbo si llega al mínimo.
  if (!inp.handbrake && n.charge! > 0) {
    if (n.charge! >= BOOST_MIN_CHARGE) n.boost = boostSeconds(n.charge!)
    n.charge = 0
  }
  // Rebufo: hay que aguantar DRAFT_HOLD_S; al salir se apaga en DRAFT_FADE_S.
  n.draft = inp.draft && !off ? Math.min(DRAFT_HOLD_S, n.draft! + dt) : 0
  if (n.draft >= DRAFT_HOLD_S - 1e-9) n.slip = 1
  else n.slip = Math.max(0, n.slip! - dt / DRAFT_FADE_S)

  const h = dt / SUBSTEPS
  for (let i = 0; i < SUBSTEPS; i++) step1(n, inp, surf, h, t)

  n.boost = n.boost! - dt > 1e-9 ? n.boost! - dt : 0
  if (inp.handbrake && !off && n.hit === undefined && drifting(n)) n.charge = Math.min(1, n.charge! + dt / DRIFT_FILL_S)
  return n
}

/** Derrape de verdad: deprisa, hacia delante (un trompo de culo no es derrape) y con la velocidad desviada del morro. */
function drifting(c: Car): boolean {
  if (Math.hypot(c.vx, c.vy) <= DRIFT_MIN_SPEED) return false
  const ca = Math.cos(c.angle)
  const sa = Math.sin(c.angle)
  const vlong = c.vx * ca + c.vy * sa
  return vlong > 0 && Math.atan2(Math.abs(c.vy * ca - c.vx * sa), vlong) > DRIFT_MIN_SLIP
}

/**
 * Choque con el rival: solo cambia `mine`. Cambio de velocidad ≤ BUMP_MAX y
 * separación ≤ BUMP_SEP_MAX, para que un solapamiento grande (salto de
 * interpolación) no me lance fuera ni me meta en un muro; stepCar saca de muros.
 */
export function bumpCar(mine: Car, other: { x: number; y: number; vx: number; vy: number }): Car {
  const dx = mine.x - other.x
  const dy = mine.y - other.y
  const d = Math.hypot(dx, dy)
  const overlap = 2 * CAR_RADIUS - d
  if (overlap <= 0) return mine
  let nx: number
  let ny: number
  if (d > 1e-6) {
    nx = dx / d
    ny = dy / d
  } else {
    nx = -Math.cos(mine.angle)
    ny = -Math.sin(mine.angle)
  }
  const vrel = (mine.vx - other.vx) * nx + (mine.vy - other.vy) * ny
  const dv = Math.min(BUMP_MAX, Math.max(0, -vrel) * 0.8 + overlap * 2)
  const sep = Math.min(BUMP_SEP_MAX, overlap / 2)
  const out: Car = { ...mine, x: mine.x + nx * sep, y: mine.y + ny * sep, vx: mine.vx + nx * dv, vy: mine.vy + ny * dv }
  if (dv >= CRASH_MIN_SPEED) crash(out, dv)
  return out
}

export type { Vec }
