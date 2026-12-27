// Progreso de carrera: vueltas, clasificación, diferencias y reglas del final.
// Todo indexado por id de jugador (pensado para N), sin puntos de control.

import type { MatchStats } from '../../core/contracts'
import { FINISH_GRACE_MS, LAP_MIN_FRACTION, TRACE_STEP } from './config'
import type { Car } from './car'
import { type Track, project } from './track'

export type Progress = { lap: number; s: number; i: number; dist: number; finishMs: number | null; trace: number[] }

export type RaceOutcome = { winner: string | 'draw' | null; done: boolean }

export function newProgress(t: Track, car: Car): Progress {
  const { s, i } = project(t, car)
  // La parrilla está detrás de la meta (s cerca de length): dist ligeramente negativo.
  const dist = s > t.length / 2 ? s - t.length : s
  return { lap: 0, s, i, dist, finishMs: null, trace: [] }
}

/**
 * Avanza el progreso con la posición actual. `dist` es el recorrido total con signo, así que
 * ir y volver sobre la meta o dar la vuelta marcha atrás no suma nada. Una vuelta solo cuenta
 * al cruzar la meta hacia delante habiendo recorrido ≥ LAP_MIN_FRACTION de la vuelta. La traza
 * crece sobre la misma lista (la comparten el progreso anterior y el nuevo): copiarla en cada
 * escalón costaría cada vez más en el entrenamiento, que no tiene límite de vueltas.
 */
export function updateProgress(p: Progress, t: Track, car: Car, raceMs: number, laps: number): Progress {
  if (p.finishMs !== null) return p
  const { s, i } = project(t, car, p.i)
  let delta = s - p.s
  if (delta > t.length / 2) delta -= t.length
  else if (delta < -t.length / 2) delta += t.length
  const dist = p.dist + delta
  let lap = p.lap
  // Cruce hacia delante de la meta de la vuelta siguiente.
  while (dist >= (lap + 1) * t.length && dist - lap * t.length >= LAP_MIN_FRACTION * t.length) lap++
  const { trace } = p
  const k = Math.floor(dist / TRACE_STEP)
  while (trace.length <= k) trace.push(raceMs)
  const finishMs = lap >= laps ? raceMs : null
  return { lap, s, i, dist, finishMs, trace }
}

/** Terminados primero por menor tiempo; después, por más recorrido. */
export function standings(ps: Record<string, Pick<Progress, 'dist' | 'finishMs'>>): string[] {
  return Object.keys(ps).sort((a, b) => {
    const pa = ps[a]!
    const pb = ps[b]!
    if (pa.finishMs !== null && pb.finishMs !== null) return pa.finishMs - pb.finishMs
    if (pa.finishMs !== null) return -1
    if (pb.finishMs !== null) return 1
    return pb.dist - pa.dist
  })
}

/** Ms que `behind` va por detrás de `ahead` (compara cuándo pasó cada uno por el mismo punto). */
export function gapMs(ahead: Progress, behind: Progress, nowMs: number): number {
  // El de detrás puede estar aún antes de la salida (dist < 0): se compara con el paso por ella.
  const k = Math.min(Math.max(0, Math.floor(ahead.dist / TRACE_STEP)), ahead.trace.length - 1)
  if (k < 0) return 0
  const tb = behind.trace[k]
  const ta = ahead.trace[k]!
  // Si el de detrás aún no llegó al punto, al menos le saca lo que lleva esperando.
  return Math.max(0, (tb ?? nowMs) - ta)
}

export function decide(finish: Record<string, number | null>, firstFinishHostMs: number | null, hostNowMs: number): RaceOutcome {
  const times = Object.entries(finish).filter((e): e is [string, number] => e[1] !== null)
  if (times.length === 0) return { winner: null, done: false }
  const all = times.length === Object.keys(finish).length
  const graceOver = firstFinishHostMs !== null && hostNowMs - firstFinishHostMs >= FINISH_GRACE_MS
  if (!all && !graceOver) return { winner: null, done: false }
  const best = Math.min(...times.map((e) => e[1]))
  const tied = times.filter((e) => e[1] === best)
  return { winner: tied.length > 1 ? 'draw' : tied[0]![0], done: true }
}

const RACE_TIME = String.raw`(\d{1,2}):([0-5]\d)\.(\d)|DNF`
const RACE_SCORE = new RegExp(`^(?:${RACE_TIME})-(?:${RACE_TIME})$`)

/** Décimas de un tiempo «m:ss.d»; DNF = Infinity. */
const tenths = (m?: string, s?: string, d?: string) => (m === undefined ? Infinity : (Number(m) * 60 + Number(s)) * 10 + Number(d))

/**
 * ¿Cuadra el marcador de carrera «m:ss.d-m:ss.d» (anfitrión primero; DNF quien no terminó) con
 * que gane `winner`? El ganador terminó y no tiene peor tiempo (con las décimas truncadas, una
 * victoria por menos de 0,1 s da el mismo marcador).
 */
export function raceScoreFits(score: string, winner: 'host' | 'guest'): boolean {
  const m = RACE_SCORE.exec(score)
  if (!m) return false
  const host = tenths(m[1], m[2], m[3])
  const guest = tenths(m[4], m[5], m[6])
  const [mine, theirs] = winner === 'host' ? [host, guest] : [guest, host]
  return mine !== Infinity && mine <= theirs
}

/** Tiempo de carrera «m:ss.d» (décimas truncadas): 83 456 ms → «1:23.4». */
export function formatRaceTime(ms: number): string {
  const d = Math.floor(Math.max(0, ms) / 100)
  const m = Math.floor(d / 600)
  const s = Math.floor((d % 600) / 10)
  return `${m}:${String(s).padStart(2, '0')}.${d % 10}`
}

/** «+1,4 s» (voy detrás), «−0,8 s» (voy delante), «0,0 s». */
export function formatGap(ms: number): string {
  const sign = ms > 0 ? '+' : ms < 0 ? '−' : ''
  return `${sign}${(Math.abs(ms) / 1000).toFixed(1).replace('.', ',')} s`
}

/** Instante (ms de carrera) en que se pasó por `dist`, interpolando la traza; null si aún no se llegó. */
function timeAt(trace: number[], dist: number): number | null {
  const k = Math.floor(dist / TRACE_STEP)
  const a = trace[k]
  if (a === undefined) return null
  const b = trace[k + 1]
  // Aún no se ha pasado al siguiente escalón: no se puede interpolar; el escalón anterior es una cota (≤ TRACE_STEP antes).
  if (b === undefined) return a
  return a + ((dist - k * TRACE_STEP) / TRACE_STEP) * (b - a)
}

/**
 * Ms de cada vuelta completada, sacados de la traza de tiempos (que se guarda con el progreso, así
 * que sobrevive a una recarga). La primera vuelta cuenta desde que se cruza la meta por primera vez
 * (la parrilla está detrás); la última, hasta el tiempo final exacto.
 */
export function lapTimes(p: Progress, t: Track): number[] {
  const out: number[] = []
  let start = timeAt(p.trace, 0) ?? 0
  for (let n = 1; n <= p.lap; n++) {
    const end = n === p.lap && p.finishMs !== null ? p.finishMs : timeAt(p.trace, n * t.length)
    if (end === null) break
    out.push(Math.max(0, Math.round(end - start)))
    start = end
  }
  return out
}

/** Mejor y última vuelta (null hasta la primera). */
export function bestLast(laps: number[]): { best: number; last: number } | null {
  return laps.length ? { best: Math.min(...laps), last: laps[laps.length - 1]! } : null
}

/**
 * Filas de la pantalla de resultado desde mi perspectiva (con el resultado ya decidido: un tiempo
 * null es «DNF» para los dos). El rival «—» en sus vueltas: de él solo llega el tiempo final.
 */
export function raceStats(myMs: number | null, rivalMs: number | null, laps: number[]): MatchStats {
  const best = bestLast(laps)
  return {
    rows: [
      { label: 'Tiempo', me: myMs === null ? 'DNF' : formatRaceTime(myMs), opp: rivalMs === null ? 'DNF' : formatRaceTime(rivalMs) },
      { label: 'Mejor vuelta', me: best ? formatRaceTime(best.best) : '—', opp: '—' },
      ...laps.map((ms, i) => ({ label: `Vuelta ${i + 1}`, me: formatRaceTime(ms), opp: '—' })),
    ],
  }
}
