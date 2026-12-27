import { describe, expect, it } from 'vitest'
import { FINISH_GRACE_MS, TRACE_STEP } from '../../../src/games/racing/config'
import { type Car, newCar } from '../../../src/games/racing/car'
import { type Progress, decide, formatRaceTime, formatGap, gapMs, lapTimes, newProgress, raceScoreFits, raceStats, standings, updateProgress } from '../../../src/games/racing/race'
import { type Track, type Vec, buildTrack, pointAt } from '../../../src/games/racing/track'

function ring(): Track {
  const center: Vec[] = []
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2
    center.push({ x: Math.cos(a) * 3000, y: Math.sin(a) * 3000 })
  }
  return buildTrack({ id: 'indianapolis', name: 'Prueba', tagline: '', center, width: 400, runoff: 300, base: 'asphalt', obstacles: [], theme: 'oval', car: 'f1' })
}

const at = (t: Track, s: number): Car => {
  const p = pointAt(t, s)
  return { x: p.x, y: p.y, vx: 0, vy: 0, angle: p.angle, skid: 0 }
}

/** Mueve el coche a lo largo de la línea central de s0 a s1 en pasos de 20 u; 1 ms por unidad. */
function drive(t: Track, pr: Progress, s0: number, s1: number, laps = 3, ms0 = 0): Progress {
  const dir = Math.sign(s1 - s0)
  let p = pr
  for (let s = s0; dir > 0 ? s <= s1 : s >= s1; s += dir * 20) {
    p = updateProgress(p, t, at(t, s), ms0 + Math.abs(s - s0), laps)
  }
  return p
}

describe('progreso y vueltas', () => {
  const t = ring()
  const L = t.length

  it('3 vueltas por la línea central → lap 3 y finishMs', () => {
    let p = newProgress(t, newCar(t, 0))
    expect(p.dist).toBeLessThan(0)
    p = drive(t, p, -100, 3 * L + 100)
    expect(p.lap).toBe(3)
    expect(p.finishMs).not.toBeNull()
    const f = p.finishMs
    p = updateProgress(p, t, at(t, 5), 999999, 3)
    expect(p.finishMs).toBe(f)
  })

  it('la salida desde la parrilla no cuenta la primera cruzada como vuelta', () => {
    let p = newProgress(t, at(t, -100))
    p = drive(t, p, -100, 100)
    expect(p.lap).toBe(0)
    p = drive(t, p, 100, L + 100)
    expect(p.lap).toBe(1)
  })

  it('ir y volver 10 veces sobre la meta no suma vueltas', () => {
    let p = newProgress(t, at(t, -100))
    for (let k = 0; k < 10; k++) {
      p = drive(t, p, -100, 100, 3, k * 1000)
      p = drive(t, p, 100, -100, 3, k * 1000 + 500)
    }
    expect(p.lap).toBe(0)
    p = drive(t, p, 0, 0 + 40)
    expect(p.lap).toBe(0)
  })

  it('dar una vuelta entera marcha atrás no suma', () => {
    let p = newProgress(t, at(t, 100))
    p = drive(t, p, 100, 100 - L - 200)
    expect(p.lap).toBe(0)
    expect(p.dist).toBeLessThan(0)
    expect(p.finishMs).toBeNull()
  })

  it('traza: dist alcanza k·TRACE_STEP en ms crecientes', () => {
    let p = newProgress(t, at(t, -100))
    p = drive(t, p, -100, 1000)
    expect(p.trace.length).toBeGreaterThan(5)
    expect(p.trace[2]! - p.trace[1]!).toBeGreaterThanOrEqual(0)
  })
})

const P = (dist: number, finishMs: number | null = null) => ({ dist, finishMs })

describe('standings', () => {
  it('terminado antes que no terminado', () => {
    expect(standings({ a: P(5000), b: P(100, 90000) })).toEqual(['b', 'a'])
  })
  it('entre no terminados, más dist primero', () => {
    expect(standings({ a: P(100), b: P(900) })).toEqual(['b', 'a'])
  })
  it('con 4 jugadores ordena bien', () => {
    expect(standings({ a: P(300), b: P(10, 95000), c: P(900), d: P(1, 91000) })).toEqual(['d', 'b', 'c', 'a'])
  })
})

describe('gapMs', () => {
  it('el de detrás pasa por un punto 1400 ms después', () => {
    const t = ring()
    let a = newProgress(t, at(t, 0))
    let b = newProgress(t, at(t, 0))
    for (let s = 0; s <= 1000; s += 10) {
      a = updateProgress(a, t, at(t, s), s * 10, 3)
      b = updateProgress(b, t, at(t, s), s * 10 + 1400, 3)
    }
    expect(a.trace.length).toBeGreaterThan(TRACE_STEP > 0 ? 3 : 0)
    expect(gapMs(a, b, 10000 + 1400)).toBeCloseTo(1400, -1)
  })
  it('si el de detrás aún no llegó, crece con el reloj', () => {
    const t = ring()
    let a = newProgress(t, at(t, 0))
    const b = newProgress(t, at(t, 0))
    for (let s = 0; s <= 1000; s += 10) a = updateProgress(a, t, at(t, s), s * 10, 3)
    expect(gapMs(a, b, 12000)).toBeGreaterThanOrEqual(2000)
  })
})

describe('gapMs con el de detrás en la parrilla', () => {
  it('dist < 0 (aún antes de la salida): cuenta desde que el de delante cruzó la salida, no 0', () => {
    const t = ring()
    let a = newProgress(t, at(t, t.length - 50))
    for (let s = t.length - 50; s <= t.length + 1000; s += 10) a = updateProgress(a, t, at(t, s % t.length), s, 3)
    const b = newProgress(t, at(t, t.length - 50))
    expect(b.dist).toBeLessThan(0)
    const now = a.trace[0]! + 7000
    expect(gapMs({ ...a, dist: Math.min(a.dist, b.dist) }, b, now)).toBe(7000)
  })
})

describe('decide', () => {
  it('menor tiempo gana', () => {
    expect(decide({ a: 90000, b: 91000 }, 0, 0)).toEqual({ winner: 'a', done: true })
  })
  it('empate exacto', () => {
    expect(decide({ a: 90000, b: 90000 }, 0, 0)).toEqual({ winner: 'draw', done: true })
  })
  it('plazo de gracia de 30 s', () => {
    expect(decide({ a: 90000, b: null }, 100000, 100000 + FINISH_GRACE_MS - 1000)).toEqual({ winner: null, done: false })
    expect(decide({ a: 90000, b: null }, 100000, 100000 + FINISH_GRACE_MS)).toEqual({ winner: 'a', done: true })
  })
  it('nadie terminó', () => {
    expect(decide({ a: null, b: null }, null, 1e9)).toEqual({ winner: null, done: false })
  })
})

describe('formatRaceTime', () => {
  it('m:ss.d, con las décimas truncadas', () => {
    expect(formatRaceTime(83_456)).toBe('1:23.4')
    expect(formatRaceTime(83_499)).toBe('1:23.4')
    expect(formatRaceTime(0)).toBe('0:00.0')
    expect(formatRaceTime(9_050)).toBe('0:09.0')
    expect(formatRaceTime(600_000)).toBe('10:00.0')
  })
})

describe('raceScoreFits', () => {
  it('cuadra si el ganador tiene el menor tiempo (o el mismo, por décimas truncadas) y el otro no terminó o fue más lento', () => {
    expect(raceScoreFits('1:23.4-1:24.0', 'host')).toBe(true)
    expect(raceScoreFits('1:23.4-1:24.0', 'guest')).toBe(false)
    expect(raceScoreFits('1:24.0-1:23.4', 'guest')).toBe(true)
    expect(raceScoreFits('1:23.4-1:23.4', 'guest')).toBe(true)
    expect(raceScoreFits('1:23.4-DNF', 'host')).toBe(true)
    expect(raceScoreFits('1:23.4-DNF', 'guest')).toBe(false)
    expect(raceScoreFits('DNF-0:59.9', 'guest')).toBe(true)
    expect(raceScoreFits('10:02.3-DNF', 'host')).toBe(true)
  })
  it('rechaza lo que no es «m:ss.d|DNF-m:ss.d|DNF»', () => {
    for (const s of ['DNF-DNF', '3-1', '1:23-1:24.0', '1:60.0-DNF', '1:23.4', '1:23.4-1:24.0-DNF', ' 1:23.4-DNF', '123:00.0-DNF', ''])
      expect([s, raceScoreFits(s, 'host') || raceScoreFits(s, 'guest')]).toEqual([s, false])
  })
  it('coincide con el formato de formatRaceTime', () => {
    expect(raceScoreFits(`${formatRaceTime(83_456)}-DNF`, 'host')).toBe(true)
  })
})

describe('lapTimes', () => {
  const t = ring()
  /** Traza hecha con velocidad por vuelta (ms por vuelta): lineal dentro de cada una. */
  function traceOf(lapMs: number[], lead = 1000): number[] {
    const n = Math.ceil((t.length * lapMs.length) / TRACE_STEP) + 1
    const out: number[] = []
    for (let k = 0; k < n; k++) {
      const d = k * TRACE_STEP
      const lap = Math.min(lapMs.length - 1, Math.floor(d / t.length))
      let ms = lead
      for (let i = 0; i < lap; i++) ms += lapMs[i]!
      ms += ((d - lap * t.length) / t.length) * lapMs[lap]!
      out.push(ms)
    }
    return out
  }
  const prog = (over: Partial<Progress>): Progress => ({ lap: 0, s: 0, i: 0, dist: 0, finishMs: null, trace: [], ...over })

  it('3 vueltas terminadas: cada una con su tiempo (el último, el final exacto)', () => {
    const laps = [31_200, 29_900, 30_500]
    const p = prog({ lap: 3, finishMs: 1000 + 91_600, trace: traceOf(laps) })
    const r = lapTimes(p, t)
    expect(r).toHaveLength(3)
    laps.forEach((ms, i) => expect(Math.abs(r[i]! - ms)).toBeLessThan(2))
  })

  it('a medias: solo las vueltas completadas; sin ninguna, vacío', () => {
    const p = prog({ lap: 1, trace: traceOf([31_200, 30_000, 30_000]).slice(0, Math.ceil(t.length / TRACE_STEP) + 5) })
    expect(lapTimes(p, t)).toHaveLength(1)
    expect(lapTimes(prog({ lap: 0, trace: [1000, 1100] }), t)).toEqual([])
    expect(lapTimes(prog({ lap: 2, trace: [] }), t)).toEqual([])
  })

  it('conduciendo de verdad: tres vueltas, suman lo que pasa entre cruzar la meta y el final', () => {
    let p = newProgress(t, at(t, -100))
    p = drive(t, p, -100, 3 * t.length + 40)
    expect(p.finishMs).not.toBeNull()
    const r = lapTimes(p, t)
    expect(r).toHaveLength(3)
    for (const ms of r) expect(Math.abs(ms - t.length)).toBeLessThan(80)
  })
})

describe('formatGap y raceStats', () => {
  it('formatGap con signo', () => {
    expect(formatGap(1400)).toBe('+1,4 s')
    expect(formatGap(-800)).toBe('−0,8 s')
    expect(formatGap(0)).toBe('0,0 s')
  })

  it('filas: tiempo, mejor vuelta y una por vuelta; el rival «—» en lo que no se conoce', () => {
    const s = raceStats(92_000, 95_300, [31_200, 29_900, 30_900])
    expect(s.rows).toEqual([
      { label: 'Tiempo', me: '1:32.0', opp: '1:35.3' },
      { label: 'Mejor vuelta', me: '0:29.9', opp: '—' },
      { label: 'Vuelta 1', me: '0:31.2', opp: '—' },
      { label: 'Vuelta 2', me: '0:29.9', opp: '—' },
      { label: 'Vuelta 3', me: '0:30.9', opp: '—' },
    ])
  })

  it('sin vueltas y ninguno terminó: DNF los dos, vueltas «—»', () => {
    expect(raceStats(null, null, []).rows).toEqual([
      { label: 'Tiempo', me: 'DNF', opp: 'DNF' },
      { label: 'Mejor vuelta', me: '—', opp: '—' },
    ])
  })
})

describe('traza sin copias', () => {
  it('crecer la traza no la copia (en el entrenamiento no hay límite de vueltas)', () => {
    const t = ring()
    const p = drive(t, newProgress(t, newCar(t, 0)), -100, t.length, Infinity)
    const later = drive(t, p, t.length, 2 * t.length, Infinity, 100_000)
    expect(later.trace.length).toBeGreaterThan(t.length / TRACE_STEP)
    expect(later.trace).toBe(p.trace)
  })
})
