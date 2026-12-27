import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Car } from '../../../src/games/racing/car'
import {
  GHOST_MAX_BYTES,
  createGhostTracker,
  ghostKey,
  ghostPose,
  loadGhost,
  loadGhostOn,
  parseGhost,
  saveGhost,
  saveGhostOn,
  type Ghost,
} from '../../../src/games/racing/ghost'
import { newProgress, updateProgress } from '../../../src/games/racing/race'
import { pointAt } from '../../../src/games/racing/track'
import { TRACKS } from '../../../src/games/racing/tracks'

const track = TRACKS.indianapolis
const lap = (ms: number): Ghost => ({ ms, s: Array.from({ length: Math.floor(ms / 100) + 1 }, (_, i) => [i * 10, 5, 0.5]).flat() })

beforeEach(() => localStorage.clear())

describe('guardar y leer el fantasma', () => {
  it('clave por circuito; ida y vuelta', () => {
    expect(ghostKey('monaco')).toBe('rc-ghost-monaco-v1')
    const g = lap(1000)
    expect(saveGhost('monaco', g)).toBe(true)
    expect(loadGhost('monaco')).toEqual(g)
    expect(loadGhost('indianapolis')).toBeNull()
  })

  it.each([
    ['no es JSON', '{{'],
    ['no es un objeto', '7'],
    ['sin tiempo', JSON.stringify({ s: [1, 2, 3] })],
    ['tiempo negativo', JSON.stringify({ ms: -5, s: lap(1000).s })],
    ['muestras que no van de tres en tres', JSON.stringify({ ms: 1000, s: lap(1000).s.slice(1) })],
    ['muestras que no son números', JSON.stringify({ ms: 100, s: [1, 2, 3, 'a', 2, 3] })],
    ['muestras que no cuadran con el tiempo', JSON.stringify({ ms: 60_000, s: lap(1000).s })],
    ['coordenadas imposibles', JSON.stringify({ ms: 100, s: [1e9, 2, 3, 1, 2, 3] })],
    ['enorme', JSON.stringify(lap(600_000))],
  ])('datos corruptos (%s): se ignoran', (_n, raw) => {
    localStorage.setItem(ghostKey('monaco'), raw)
    expect(loadGhost('monaco')).toBeNull()
  })

  it('no guarda más de 60 KB', () => {
    const big = lap(600_000)
    expect(JSON.stringify(big).length).toBeGreaterThan(GHOST_MAX_BYTES)
    expect(saveGhost('monaco', big)).toBe(false)
    expect(localStorage.getItem(ghostKey('monaco'))).toBeNull()
    expect(parseGhost(JSON.stringify(big))).toBeNull()
  })

  it('pose interpolada en el tiempo, con el ángulo por el camino corto; fuera de la vuelta, nada', () => {
    const g: Ghost = { ms: 200, s: [0, 0, 3.1, 10, 20, -3.1, 20, 40, -3.1] }
    expect(ghostPose(g, 50)!.x).toBeCloseTo(5)
    expect(ghostPose(g, 50)!.y).toBeCloseTo(10)
    expect(Math.abs(ghostPose(g, 50)!.angle)).toBeCloseTo(Math.PI, 1)
    expect(ghostPose(g, -1)).toBeNull()
    expect(ghostPose(g, 201)).toBeNull()
  })

  it('el interruptor se recuerda (encendido por defecto)', () => {
    expect(loadGhostOn()).toBe(true)
    saveGhostOn(false)
    expect(loadGhostOn()).toBe(false)
    saveGhostOn(true)
    expect(loadGhostOn()).toBe(true)
  })
})

/** Recorre la línea central a `v` u/s llamando al seguidor como el controlador (60 Hz). */
function drive(
  tr: ReturnType<typeof createGhostTracker>,
  speed: number | ((lap: number) => number),
  laps: number,
  fromS = -60,
  fromMs = 0,
  onStep?: (s: number) => void,
) {
  let v = typeof speed === 'number' ? speed : speed(0)
  const at = (s: number): Car => ({ ...pointAt(track, s), vx: v, vy: 0, skid: 0 })
  let prog = newProgress(track, at(fromS))
  let ms = fromMs
  let s = fromS
  const news: NonNullable<ReturnType<typeof tr.news>>[] = []
  const poses: { ms: number; lap: number; x: number; y: number; pose: ReturnType<typeof tr.pose> }[] = []
  while (prog.finishMs === null && ms < 600_000) {
    ms += 1000 / 60
    if (typeof speed === 'function') v = speed(prog.lap)
    s += v / 60
    onStep?.(s)
    const c = at(s)
    prog = updateProgress(prog, track, c, Math.round(ms), laps)
    tr.step(prog, c, Math.round(ms))
    const n = tr.news()
    if (n && news[news.length - 1]?.id !== n.id) news.push(n)
    poses.push({ ms: Math.round(ms), lap: prog.lap, x: c.x, y: c.y, pose: tr.pose(Math.round(ms)) })
  }
  return { news, poses }
}

describe('seguidor de la mejor vuelta', () => {
  it('la primera vuelta se guarda sin diferencia que enseñar; el fantasma aparece al cruzar meta', () => {
    const tr = createGhostTracker(track, 'indianapolis')
    const { news, poses } = drive(tr, 400, 1)
    expect(news).toEqual([{ id: 1, ms: expect.any(Number), diffMs: null, record: false }])
    const g = loadGhost('indianapolis')!
    expect(g.ms).toBe(news[0]!.ms)
    expect(g.ms).toBeCloseTo((track.length / 400) * 1000, -3)
    expect(poses.every((p) => p.pose === null)).toBe(true)
  })

  it('más rápido: «mejor vuelta» con la diferencia y se guarda; el fantasma sigue al coche lento', () => {
    drive(createGhostTracker(track, 'indianapolis'), 400, 1)
    const slow = loadGhost('indianapolis')!.ms
    const tr = createGhostTracker(track, 'indianapolis')
    const { news, poses } = drive(tr, 500, 2)
    expect(news[0]).toMatchObject({ record: true })
    expect(news[0]!.diffMs).toBeLessThan(-1000)
    expect(loadGhost('indianapolis')!.ms).toBeLessThan(slow)
    // Antes de cruzar la meta, sin fantasma.
    expect(poses[0]!.pose).toBeNull()
    // En la segunda vuelta corre contra la primera (la suya): va pegado.
    const second = poses.filter((p) => p.lap === 1 && p.pose)
    expect(second.length).toBeGreaterThan(100)
    for (const p of second.slice(30, -10)) expect(Math.hypot(p.pose!.x - p.x, p.pose!.y - p.y)).toBeLessThan(60)
  })

  it('más lento: diferencia positiva y no se guarda', () => {
    drive(createGhostTracker(track, 'indianapolis'), 500, 1)
    const g = loadGhost('indianapolis')
    const { news } = drive(createGhostTracker(track, 'indianapolis'), 400, 1)
    expect(news[0]!.record).toBe(false)
    expect(news[0]!.diffMs).toBeGreaterThan(1000)
    expect(loadGhost('indianapolis')).toEqual(g)
  })

  it('tras recargar a media vuelta, esa vuelta no vale para el fantasma', () => {
    const tr = createGhostTracker(track, 'indianapolis')
    drive(tr, 500, 1, track.length / 2, 5000)
    expect(loadGhost('indianapolis')).toBeNull()
  })
})

describe('solo vueltas corridas enteras, y sin contradecir lo guardado', () => {
  it('descartar la vuelta en curso: no se guarda aunque luego se cruce la meta', () => {
    const tr = createGhostTracker(track, 'indianapolis')
    let done = false
    const { news } = drive(tr, 500, 1, -60, 0, (s) => {
      if (!done && s > track.length / 2) {
        done = true
        tr.discard()
      }
    })
    expect(loadGhost('indianapolis')).toBeNull()
    expect(news.every((n) => !n.record)).toBe(true)
  })

  it('descartar justo tras cruzar la meta no pierde la vuelta ya corrida', () => {
    const tr = createGhostTracker(track, 'indianapolis')
    let done = false
    drive(tr, 500, 2, -60, 0, (s) => {
      if (!done && s > track.length + 1) {
        done = true
        tr.discard()
      }
    })
    expect(loadGhost('indianapolis')).not.toBeNull()
  })

  it('si el almacenamiento falla, el récord vale en memoria durante la carrera', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('lleno')
    })
    const tr = createGhostTracker(track, 'indianapolis')
    const { news, poses } = drive(tr, (lap) => [400, 500, 450][lap] ?? 450, 3)
    spy.mockRestore()
    expect(news[1]).toMatchObject({ record: true })
    // La tercera se compara con la segunda, no vuelve a «no hay marca».
    expect(news[2]).toMatchObject({ record: false })
    expect(news[2]!.diffMs).toBeGreaterThan(500)
    expect(poses.filter((q) => q.lap === 2 && q.pose).length).toBeGreaterThan(100)
  })
})

describe('vuelta cruzada con la traza aún pendiente', () => {
  /** Mi primera vuelta a 500 u/s; con `discard`, se deja de correr en el mismo paso en que se cruza la meta. */
  function firstLap(discard: boolean) {
    localStorage.clear()
    const tr = createGhostTracker(track, 'indianapolis')
    let done = false
    const { news } = drive(
      {
        ...tr,
        step(p, car, ms) {
          tr.step(p, car, ms)
          if (discard && !done && p.lap === 1) {
            done = true
            // El tiempo aún no era firme: nada anunciado todavía.
            expect(tr.news()).toBeNull()
            tr.discard()
          }
        },
      },
      500,
      2,
    )
    return { news, saved: loadGhost('indianapolis') }
  }

  it('no se pierde, y su tiempo es el mismo que dejándola asentar (no sale más rápida)', () => {
    const calm = firstLap(false)
    const cut = firstLap(true)
    expect(cut.news[0]).toMatchObject({ id: 1 })
    expect(cut.saved).not.toBeNull()
    expect(Math.abs(cut.news[0]!.ms - calm.news[0]!.ms)).toBeLessThanOrEqual(30)
  })
})

describe('la primera vuelta también es fantasma', () => {
  const speeds = (first: number, second: number) => (l: number) => (l === 0 ? track.length / first : track.length / second)

  it('1.ª en 40 s y 2.ª en 39 s: hay fantasma tras la 1.ª y la 2.ª es «¡Mejor vuelta!»', () => {
    const tr = createGhostTracker(track, 'indianapolis')
    let afterFirst: number | undefined
    const { news } = drive(tr, speeds(40, 39), 2, -60, 0, (s) => {
      if (s > track.length + 200) afterFirst ??= loadGhost('indianapolis')?.ms
    })
    expect(afterFirst).toBeCloseTo(40_000, -3)
    expect(news[1]).toMatchObject({ id: 2, record: true })
    expect(loadGhost('indianapolis')!.ms).toBe(news[1]!.ms)
  })

  it('si la 1.ª es la más rápida, se queda ella', () => {
    const { news } = drive(createGhostTracker(track, 'indianapolis'), speeds(39, 40), 2)
    expect(news[1]).toMatchObject({ record: false })
    expect(loadGhost('indianapolis')!.ms).toBe(news[0]!.ms)
  })
})
