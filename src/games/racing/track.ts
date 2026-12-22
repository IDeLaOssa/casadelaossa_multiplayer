// Geometría de un circuito: de la línea central salen los muros, la proyección
// (cuánto llevas recorrido y cuánto te has apartado), los suelos y la parrilla.

import type { CircuitId } from './tracks'

export type Vec = { x: number; y: number }
export type Surface = 'asphalt' | 'dirt' | 'snow' | 'ice' | 'grass'

/** Coche del circuito: F1 en asfalto, rally en tierra, rally con focos y clavos en nieve. */
export type CarStyle = 'f1' | 'rally' | 'rally-snow'

export type TrackDef = {
  id: CircuitId
  name: string
  tagline: string // «Asfalto · rápido»
  /** Línea central cerrada (sin repetir el primer punto), en sentido de carrera. */
  center: Vec[]
  /** Anchura de la pista. */
  width: number
  /** Franja de fuera de pista a cada lado (después, muro). */
  runoff: number
  /** Suelo de la pista. */
  base: Exclude<Surface, 'grass'>
  /** Tramos (fracción 0..1 de la vuelta) con otro suelo, p. ej. hielo. */
  patches?: { from: number; to: number; surface: Surface }[]
  /** Polígonos de muro anti-atajo. */
  obstacles?: Vec[][]
  theme: 'oval' | 'city' | 'dirt' | 'snow' | 'gp'
  /** Cómo se dibuja el coche (solo aspecto: la colisión es la misma). */
  car: CarStyle
}

export type Track = TrackDef & {
  /** Línea central remuestreada (≤ RESAMPLE u entre puntos). */
  pts: Vec[]
  /** Longitud acumulada hasta cada punto; `cum[0] = 0`. */
  cum: number[]
  length: number
  /** Bordes exterior e interior a width/2 + runoff, más los obstáculos. */
  walls: [Vec, Vec][]
  bounds: { x0: number; y0: number; x1: number; y1: number }
}

export const RESAMPLE = 10
/** Ventana (en puntos) de la búsqueda cerca de una pista previa. */
const HINT_WINDOW = 30

function dist(a: Vec, b: Vec): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function buildTrack(def: TrackDef): Track {
  const pts: Vec[] = []
  const n0 = def.center.length
  for (let i = 0; i < n0; i++) {
    const a = def.center[i]!
    const b = def.center[(i + 1) % n0]!
    const steps = Math.max(1, Math.ceil(dist(a, b) / RESAMPLE))
    for (let k = 0; k < steps; k++) {
      const u = k / steps
      pts.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u })
    }
  }
  const n = pts.length
  const cum: number[] = [0]
  for (let i = 1; i < n; i++) cum.push(cum[i - 1]! + dist(pts[i - 1]!, pts[i]!))
  const length = cum[n - 1]! + dist(pts[n - 1]!, pts[0]!)

  const off = def.width / 2 + def.runoff
  const left: Vec[] = []
  const right: Vec[] = []
  for (let i = 0; i < n; i++) {
    const p = pts[(i - 1 + n) % n]!
    const q = pts[(i + 1) % n]!
    const len = dist(p, q) || 1
    const nx = -(q.y - p.y) / len
    const ny = (q.x - p.x) / len
    const c = pts[i]!
    left.push({ x: c.x + nx * off, y: c.y + ny * off })
    right.push({ x: c.x - nx * off, y: c.y - ny * off })
  }
  const walls: [Vec, Vec][] = []
  for (let i = 0; i < n; i++) {
    walls.push([left[i]!, left[(i + 1) % n]!])
    walls.push([right[i]!, right[(i + 1) % n]!])
  }
  for (const poly of def.obstacles ?? []) {
    for (let i = 0; i < poly.length; i++) walls.push([poly[i]!, poly[(i + 1) % poly.length]!])
  }

  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [a, b] of walls) {
    for (const p of [a, b]) {
      x0 = Math.min(x0, p.x)
      y0 = Math.min(y0, p.y)
      x1 = Math.max(x1, p.x)
      y1 = Math.max(y1, p.y)
    }
  }
  return { ...def, pts, cum, length, walls, bounds: { x0, y0, x1, y1 } }
}

function projectRange(t: Track, p: Vec, from: number, count: number) {
  const n = t.pts.length
  let best = { s: 0, d: 0, i: 0, dd: Infinity }
  for (let k = 0; k < count; k++) {
    const i = (((from + k) % n) + n) % n
    const a = t.pts[i]!
    const b = t.pts[(i + 1) % n]!
    const vx = b.x - a.x
    const vy = b.y - a.y
    const l2 = vx * vx + vy * vy || 1
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2))
    const qx = a.x + vx * u
    const qy = a.y + vy * u
    const dd = Math.hypot(p.x - qx, p.y - qy)
    if (dd < best.dd) {
      const l = Math.sqrt(l2)
      // Signo: positivo a la derecha del sentido de avance (y hacia abajo).
      const side = Math.sign(vx * (p.y - a.y) - vy * (p.x - a.x))
      best = { s: t.cum[i]! + u * l, d: side * dd, i, dd }
    }
  }
  return best
}

/**
 * Proyección de `p` sobre la línea central. `s`: arco en [0, length); `d`: distancia
 * lateral con signo (positiva a la derecha del sentido de carrera); `i`: segmento.
 * Con `hint` (el `i` anterior) solo se busca cerca, salvo que se haya perdido la pista.
 */
export function project(t: Track, p: Vec, hint?: number): { s: number; d: number; i: number } {
  const n = t.pts.length
  let r: ReturnType<typeof projectRange>
  if (hint === undefined) r = projectRange(t, p, 0, n)
  else {
    r = projectRange(t, p, hint - HINT_WINDOW, HINT_WINDOW * 2 + 1)
    if (r.dd > t.width) r = projectRange(t, p, 0, n)
  }
  return { s: r.s % t.length, d: r.d, i: r.i }
}

export function surfaceAt(t: Track, p: Vec, hint?: number): Surface {
  const { s, d } = project(t, p, hint)
  if (Math.abs(d) > t.width / 2) return 'grass'
  const f = s / t.length
  for (const patch of t.patches ?? []) {
    if (f >= patch.from && f < patch.to) return patch.surface
  }
  return t.base
}

/** Punto de la línea central a distancia `s` (cualquier real, se envuelve) y rumbo de avance. */
export function pointAt(t: Track, s: number): { x: number; y: number; angle: number } {
  const sw = ((s % t.length) + t.length) % t.length
  const n = t.pts.length
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (t.cum[mid]! <= sw) lo = mid
    else hi = mid - 1
  }
  const a = t.pts[lo]!
  const b = t.pts[(lo + 1) % n]!
  const l = dist(a, b) || 1
  const u = (sw - t.cum[lo]!) / l
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, angle: Math.atan2(b.y - a.y, b.x - a.x) }
}

/** Distancia de la primera fila de parrilla a la meta y entre filas. */
const GRID_FIRST = 60
const GRID_ROW = 90

/** Parrilla detrás de la meta (s = 0): filas de 2, el slot 0 a la izquierda. */
export function gridSlot(t: Track, slot: 0 | 1 | 2 | 3): { x: number; y: number; angle: number } {
  const row = slot >> 1
  const p = pointAt(t, -(GRID_FIRST + GRID_ROW * row))
  const side = slot % 2 === 0 ? 1 : -1 // izquierda del avance (pantalla, y hacia abajo)
  const lat = t.width * 0.2 * side
  return { x: p.x + Math.sin(p.angle) * lat, y: p.y - Math.cos(p.angle) * lat, angle: p.angle }
}
