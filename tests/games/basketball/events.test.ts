import { describe, expect, it } from 'vitest'
import { RIM } from '../../../src/games/basketball/config'
import type { BcView } from '../../../src/games/basketball/controller'
import { eventColor, matchEvents } from '../../../src/games/basketball/events'
import { initialWorld, type ShotInFlight, type World } from '../../../src/games/basketball/physics'
import { advanceShot, blockShot, releaseShot } from '../../../src/games/basketball/shot'

const view = (f: (w: World) => void = () => {}, lastBasket: BcView['lastBasket'] = null): BcView => {
  const world = initialWorld()
  world.pauseMs = 0
  f(world)
  return { world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: 40, canBlock: false, lastBasket }
}
const shot = (extra: Partial<ShotInFlight> = {}): ShotInFlight => ({
  n: 1, by: 'host', points: 2, make: true, from: { x: 600, y: 350 }, t: 100, T: 800, seed: 1, kind: 'jump', ...extra,
})
const flying = (extra: Partial<ShotInFlight> = {}) => (w: World) => {
  w.shot = shot(extra)
  w.ball = { ...w.ball, x: 700, y: 350, z: 100 }
}
const loose = (w: World) => {
  w.owner = null
  w.ball = { ...w.ball, x: 650, y: 350 }
}
const kinds = (a: BcView | null, b: BcView) => matchEvents(a, b).map((e) => e.kind)

describe('sucesos del baloncesto', () => {
  it('sin fotograma anterior o sin cambios no hay nada', () => {
    expect(kinds(null, view())).toEqual([])
    expect(kinds(view(), view())).toEqual([])
  })
  it('canasta en el aro; si el tiro era un mate, mate', () => {
    const b = { n: 1, by: 'host' as const, points: 2 as const }
    expect(matchEvents(view(flying()), view(() => {}, b))).toEqual([{ kind: 'basket', by: 'host', at: RIM }])
    expect(kinds(view(flying({ kind: 'dunk', T: 300 })), view(() => {}, b))).toEqual(['dunk'])
    expect(kinds(view(() => {}, b), view(() => {}, b))).toEqual([])
  })
  it('tapón: el tiro desaparece antes de llegar o la carga acaba con el balón suelto; un fallo no', () => {
    expect(kinds(view(flying()), view(loose))).toEqual(['block'])
    expect(kinds(view((w) => (w.players.host.state = 'shooting')), view(loose))).toEqual(['block'])
    expect(kinds(view(flying({ t: 790 })), view(loose))).toEqual([])
  })
  it('robo: el balón cambia de manos en juego; un saque no', () => {
    const guest = (w: World) => {
      w.owner = 'guest'
    }
    expect(matchEvents(view(), view(guest))).toMatchObject([{ kind: 'steal', by: 'guest' }])
    expect(kinds(view(), view((w) => { guest(w); w.pauseMs = 900 }))).toEqual([])
  })
})

describe('fallo frente a tapón con fotogramas o mensajes saltados', () => {
  /** Tiro fallado desde `from`, visto a los `t` ms, y la pista `later` ms después del rebote. */
  function miss(from: { x: number; y: number }, seed: number, later: number, t = 100) {
    const w = initialWorld()
    w.pauseMs = 0
    Object.assign(w.players.host, from)
    const shooting = releaseShot(w, 'host', 620, 1, seed)
    shooting.shot = { ...shooting.shot!, make: false }
    const before = advanceShot(shooting, t / 1000).world
    const landed = advanceShot(before, (before.shot!.T - t + 1) / 1000).world
    const b = landed.ball
    landed.ball = { ...b, x: b.x + (b.vx * later) / 1000, y: b.y + (b.vy * later) / 1000 }
    return { shooting: before, after: landed }
  }
  const asView = (world: World): BcView => ({ ...view(), world })

  it('un fallo no es un tapón aunque se pierda todo el vuelo', () => {
    let blocks = 0
    for (const from of [{ x: 300, y: 350 }, { x: 600, y: 120 }, { x: 700, y: 600 }, { x: 420, y: 500 }]) {
      for (let seed = 1; seed <= 100; seed++) {
        for (const later of [0, 120]) {
          const m = miss(from, seed, later)
          blocks += matchEvents(asView(m.shooting), asView(m.after)).length
        }
      }
    }
    expect(blocks).toBe(0)
  })

  it('un tapón de verdad sigue contando, también con fotogramas saltados', () => {
    for (const from of [{ x: 300, y: 350 }, { x: 600, y: 120 }, { x: 700, y: 600 }]) {
      const m = miss(from, 5, 0)
      const later = advanceShot(m.shooting, 0.2).world
      expect(kinds(asView(m.shooting), asView(blockShot(later, 'guest')))).toEqual(['block'])
    }
  })

  it('tapón a la carga', () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.players.host.state = 'shooting'
    expect(kinds(asView(w), asView(blockShot(w, 'guest')))).toEqual(['block'])
  })
})

describe('color del suceso', () => {
  const c = { mine: 1, rival: 2, neutral: 3 }
  it('de quién es; sin autor, neutro', () => {
    expect(eventColor('host', 'host', c)).toBe(1)
    expect(eventColor('guest', 'host', c)).toBe(2)
    expect(eventColor(null, 'host', c)).toBe(3)
  })
})
