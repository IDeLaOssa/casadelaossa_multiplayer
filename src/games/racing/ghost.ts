// Fantasma de la mejor vuelta: se graba cada vuelta, la más rápida de cada circuito se guarda en
// este navegador y en las siguientes carreras corre contigo. Solo se ve: no toca la carrera ni la red.

import type { Car } from './car'
import { MAX_RACE_MS } from './protocol'
import { lapTimes, type Progress } from './race'
import { TRACE_STEP } from './config'
import type { Track } from './track'
import type { CircuitId } from './tracks'

export const GHOST_SAMPLE_MS = 100
/** Tope de lo guardado por circuito (caracteres, todos de 1 byte). */
export const GHOST_MAX_BYTES = 60 * 1024
/** Muestras de más o de menos que se toleran respecto al tiempo (el tiempo sale de la traza). */
const SAMPLE_SLACK = 3
const MAX_VALUE = 1e6
const ON_KEY = 'rc-ghost-show'

/** `ms`: tiempo de la vuelta. `s`: x, y, ángulo de cada muestra, seguidos, desde el paso por meta. */
export type Ghost = { ms: number; s: number[] }
export type Pose = { x: number; y: number; angle: number }
/** Al cerrar una vuelta: diferencia con la mejor anterior (null si no había) y si es nueva mejor. */
export type LapNews = { id: number; ms: number; diffMs: number | null; record: boolean }

export const ghostKey = (circuit: CircuitId) => `rc-ghost-${circuit}-v1`

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Datos corruptos o demasiado grandes → null. */
export function parseGhost(raw: string | null): Ghost | null {
  if (raw === null || raw.length > GHOST_MAX_BYTES) return null
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const { ms, s } = v as { ms?: unknown; s?: unknown }
  if (!num(ms) || ms <= 0 || ms > MAX_RACE_MS || !Array.isArray(s) || s.length < 6 || s.length % 3 !== 0) return null
  if (!s.every((n) => num(n) && Math.abs(n) <= MAX_VALUE)) return null
  if (Math.abs(s.length / 3 - (Math.floor(ms / GHOST_SAMPLE_MS) + 1)) > SAMPLE_SLACK) return null
  return { ms, s: s as number[] }
}

export function loadGhost(circuit: CircuitId): Ghost | null {
  try {
    return parseGhost(localStorage.getItem(ghostKey(circuit)))
  } catch {
    return null
  }
}

/** false si no cabe o no hay almacenamiento. */
export function saveGhost(circuit: CircuitId, g: Ghost): boolean {
  const raw = JSON.stringify(g)
  if (raw.length > GHOST_MAX_BYTES) return false
  try {
    localStorage.setItem(ghostKey(circuit), raw)
    return true
  } catch {
    return false
  }
}

export function loadGhostOn(): boolean {
  try {
    return localStorage.getItem(ON_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveGhostOn(on: boolean): void {
  try {
    localStorage.setItem(ON_KEY, on ? '1' : '0')
  } catch {
    /* sin almacenamiento */
  }
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f
const lerpAngle = (a: number, b: number, f: number) => {
  const d = b - a
  return a + (d - 2 * Math.PI * Math.round(d / (2 * Math.PI))) * f
}

/** Dónde iba el fantasma a `tMs` del paso por meta; fuera de la vuelta, null. */
export function ghostPose(g: Ghost, tMs: number): Pose | null {
  if (tMs < 0 || tMs > g.ms) return null
  const last = g.s.length / 3 - 1
  const at = Math.min(last, tMs / GHOST_SAMPLE_MS)
  const i = Math.floor(at)
  const j = Math.min(last, i + 1)
  const f = at - i
  const a = i * 3
  const b = j * 3
  return { x: lerp(g.s[a]!, g.s[b]!, f), y: lerp(g.s[a + 1]!, g.s[b + 1]!, f), angle: lerpAngle(g.s[a + 2]!, g.s[b + 2]!, f) }
}

const r1 = (v: number) => Math.round(v)
const r2 = (v: number) => Math.round(v * 100) / 100

export type GhostTracker = {
  /** Tras cada paso de mi coche en carrera, con su progreso ya actualizado. */
  step(p: Progress, car: Car, raceMs: number): void
  /** Se deja de correr (o de mirar): la vuelta en curso no cuenta (una ya cruzada, sí). */
  discard(): void
  /** El fantasma ahora: null antes de cruzar la meta, sin vuelta guardada o cuando ya habría terminado. */
  pose(raceMs: number): Pose | null
  /** Lo de la última vuelta cerrada. */
  news(): LapNews | null
}

/**
 * Sigue mis vueltas. Solo se graban las que se ven empezar al cruzar la meta (tras una recarga a
 * media vuelta, esa no vale). Los tiempos son los de `lapTimes` (los del HUD y el resultado). Si no
 * se puede guardar, la mejor vale en memoria mientras dure la carrera.
 */
export function createGhostTracker(t: Track, circuit: CircuitId): GhostTracker {
  let best = loadGhost(circuit)
  let prev: { dist: number; ms: number; pose: Pose } | null = null
  /** Vuelta en curso (desde 0) y cuándo cruzó la meta. */
  let rec: { lap: number; t0: number; s: number[] } | null = null
  let progress: Progress | null = null
  /** Vuelta `n` completada que espera a que la traza fije su tiempo. `cross`: cuándo cruzó la meta. */
  let pending: { n: number; s: number[] | null; cross: number | null } | null = null
  let lapsSeen: number | null = null
  let startedLap = -1
  let last: LapNews | null = null

  function sample(to: { ms: number; pose: Pose }) {
    if (!rec || !prev) return
    for (;;) {
      const at = rec.t0 + (rec.s.length / 3) * GHOST_SAMPLE_MS
      if (at > to.ms) return
      const f = to.ms > prev.ms ? Math.max(0, (at - prev.ms) / (to.ms - prev.ms)) : 1
      const a = prev.pose
      const b = to.pose
      rec.s.push(r1(lerp(a.x, b.x, f)), r1(lerp(a.y, b.y, f)), r2(lerpAngle(a.angle, b.angle, f)))
    }
  }

  function resolve(p: Progress, now = false) {
    if (!pending) return
    const { n, s, cross } = pending
    // El tiempo de la vuelta es firme con la traza un escalón por delante de la meta (o al terminar).
    const step = Math.floor((n * t.length) / TRACE_STEP)
    const firm = p.finishMs !== null || p.trace.length > step + 1
    if (!now && !firm) return
    pending = null
    let ms = lapTimes(p, t)[n - 1]
    if (ms === undefined) return
    // Sin ese escalón, la traza da el paso por el anterior (antes de la meta): se completa hasta el cruce.
    if (!firm && cross !== null) ms += Math.round(cross - p.trace[step]!)
    if (ms <= 0) return
    // Manda la más rápida entre lo guardado y lo de esta carrera (guardar puede fallar).
    const stored = loadGhost(circuit)
    if (stored && (!best || stored.ms < best.ms)) best = stored
    const diffMs = best ? ms - best.ms : null
    const better = s !== null && (best === null || ms < best.ms)
    if (better) {
      best = { ms, s }
      saveGhost(circuit, best)
    }
    last = { id: n, ms, diffMs, record: better && diffMs !== null }
  }

  return {
    step(p, car, raceMs) {
      const now = { dist: p.dist, ms: raceMs, pose: { x: car.x, y: car.y, angle: car.angle } }
      const completed = lapsSeen !== null && p.lap > lapsSeen
      lapsSeen = p.lap
      sample(now)
      // Paso por la meta hacia delante en este paso, y cuándo.
      const line = p.lap * t.length
      const cross = prev && prev.dist < line && p.dist >= line ? lerp(prev.ms, raceMs, (line - prev.dist) / (p.dist - prev.dist)) : null
      if (completed) {
        pending = { n: p.lap, s: rec && rec.lap === p.lap - 1 ? rec.s : null, cross }
        rec = null
      }
      // El cruce abre la vuelta `p.lap`.
      if (p.finishMs === null && p.lap > startedLap && cross !== null) {
        startedLap = p.lap
        rec = { lap: p.lap, t0: cross, s: [] }
        sample(now)
      }
      prev = now
      progress = p
      resolve(p)
    },
    discard() {
      rec = null
      // Tras el hueco no se interpola con lo de antes.
      prev = null
      if (progress) resolve(progress, true)
    },
    pose: (raceMs) => (best && rec ? ghostPose(best, raceMs - rec.t0) : null),
    news: () => last,
  }
}
