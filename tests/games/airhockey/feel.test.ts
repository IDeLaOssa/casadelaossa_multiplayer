import { describe, expect, it } from 'vitest'
import { TABLE_H, TABLE_W } from '../../../src/games/airhockey/config'
import { createTrail, tableEvents, touchLift, trailStyle } from '../../../src/games/airhockey/feel'
import { initialWorld, type World } from '../../../src/games/airhockey/physics'

const world = (puck: Partial<World['puck']> = {}, over: Partial<World> = {}): World => {
  const w = { ...initialWorld(), pauseMs: 0, ...over }
  w.puck = { ...w.puck, ...puck }
  return w
}
const kinds = (a: World | null, b: World) => tableEvents(a, b).map((e) => e.kind)

describe('sucesos entre dos fotogramas', () => {
  it('sin fotograma anterior no hay nada', () => {
    expect(tableEvents(null, world())).toEqual([])
  })
  it('«más rápido» solo al subir de nivel', () => {
    expect(kinds(world({}, { rally: 5 }), world({}, { rally: 6 }))).toContain('faster')
    expect(kinds(world({}, { rally: 6 }), world({}, { rally: 7 }))).not.toContain('faster')
    expect(kinds(world({}, { rally: 25 }), world({}, { rally: 26 }))).not.toContain('faster')
    expect(kinds(world({}, { rally: 12 }), world({}, { rally: 0 }))).not.toContain('faster')
  })
  it('golpe fuerte: sube el contador y el disco sale rápido', () => {
    const hit = tableEvents(world({}, { rally: 1 }), world({ x: 100, y: 600, vx: 0, vy: -900 }, { rally: 2 }))
    expect(hit).toContainEqual({ kind: 'hit', at: { x: 100, y: 600 } })
    expect(kinds(world({}, { rally: 1 }), world({ vy: -400 }, { rally: 2 }))).not.toContain('hit')
    expect(kinds(world({ vy: -900 }, { rally: 2 }), world({ vy: -900 }, { rally: 2 }))).not.toContain('hit')
  })
  it('gol: en la portería que encaja, a la altura por la que iba el disco (dentro de la boca)', () => {
    const a = world({ x: 300, y: 20 })
    const b = world({ x: 250, y: 225 }, { score: { host: 1, guest: 0 } })
    expect(tableEvents(a, b)).toEqual([{ kind: 'goal', by: 'host', at: { x: 300, y: 0 } }])
    const c = tableEvents(world({ x: 20, y: 880 }), world({}, { score: { host: 0, guest: 1 } }))
    expect(c).toEqual([{ kind: 'goal', by: 'guest', at: { x: (TABLE_W - 170) / 2, y: TABLE_H } }])
  })
  it('un marcador recuperado de golpe (recarga) no es un gol', () => {
    expect(kinds(world(), world({}, { score: { host: 3, guest: 2 } }))).toEqual([])
  })
  it.each([
    ['izquierda', { x: 25, y: 300, vx: -500, vy: 100 }, { x: 24, y: 302, vx: 450, vy: 100 }, { x: 0, y: 302 }],
    ['derecha', { x: 475, y: 300, vx: 500, vy: 0 }, { x: 476, y: 300, vx: -450, vy: 0 }, { x: TABLE_W, y: 300 }],
    ['fondo de arriba', { x: 60, y: 25, vx: 0, vy: -500 }, { x: 60, y: 24, vx: 0, vy: 450 }, { x: 60, y: 0 }],
    ['fondo de abajo', { x: 60, y: 875, vx: 0, vy: 500 }, { x: 60, y: 876, vx: 0, vy: -450 }, { x: 60, y: TABLE_H }],
  ])('rebote en la banda %s', (_n, a, b, at) => {
    expect(tableEvents(world(a), world(b))).toEqual([{ kind: 'band', at }])
  })
  it('ni un golpe junto a la banda ni un cambio de sentido lejos de ella son rebote', () => {
    expect(kinds(world({ x: 25, vx: -500 }, { rally: 1 }), world({ x: 25, vx: 500 }, { rally: 2 }))).not.toContain('band')
    expect(kinds(world({ x: 250, vx: -500 }), world({ x: 250, vx: 500 }))).toEqual([])
  })
})

describe('estela', () => {
  it('más larga e intensa por nivel', () => {
    for (let n = 1; n <= 4; n++) {
      expect(trailStyle(n).ms).toBeGreaterThan(trailStyle(n - 1).ms)
      expect(trailStyle(n).alpha).toBeGreaterThan(trailStyle(n - 1).alpha)
    }
    expect(trailStyle(4).alpha).toBeLessThan(1)
  })
  const run = (level: number) => {
    const t = createTrail()
    for (let i = 0; i <= 20; i++) t.push({ x: 20 + i * 20, y: 100 }, i * 16)
    return t.points(320, level)
  }
  it('continua (sin huecos), se apaga hacia la cola y crece con el nivel', () => {
    const p = run(0)
    for (let i = 1; i < p.length; i++) {
      expect(p[i].x - p[i - 1].x).toBeGreaterThan(0)
      expect(p[i].x - p[i - 1].x).toBeLessThanOrEqual(9)
      expect(p[i].alpha).toBeGreaterThanOrEqual(p[i - 1].alpha)
    }
    const len = (q: { x: number }[]) => q[q.length - 1].x - q[0].x
    expect(len(run(4))).toBeGreaterThan(len(p) * 2)
  })
  it('un salto (saque) la corta y el disco parado no deja estela', () => {
    const t = createTrail()
    t.push({ x: 250, y: 100 }, 0)
    t.push({ x: 250, y: 700 }, 16)
    expect(t.points(16, 4)).toEqual([])
    for (let i = 2; i < 40; i++) t.push({ x: 250, y: 700 }, i * 16)
    expect(t.points(39 * 16, 4)).toEqual([])
  })
})

describe('mazo por encima del dedo', () => {
  it('34 px lejos del borde inferior y 0 junto a él', () => {
    expect(touchLift(400)).toBe(34)
    expect(touchLift(84)).toBe(34)
    expect(touchLift(16)).toBe(0)
    expect(touchLift(0)).toBe(0)
    expect(touchLift(-40)).toBe(0)
  })
  it('baja de forma continua y el mazo nunca retrocede al acercar el dedo al borde', () => {
    let prevLift = touchLift(120)
    let prevMallet = 120 + prevLift
    for (let d = 119.5; d >= 0; d -= 0.5) {
      const lift = touchLift(d)
      expect(Math.abs(lift - prevLift)).toBeLessThan(0.5)
      expect(d + lift).toBeLessThan(prevMallet)
      prevLift = lift
      prevMallet = d + lift
    }
  })
})
