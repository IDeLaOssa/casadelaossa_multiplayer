import { describe, expect, it } from 'vitest'
import { RIM } from '../../../src/games/basketball/config'
import type { BcView } from '../../../src/games/basketball/controller'
import { matchEvents } from '../../../src/games/basketball/events'
import { initialWorld, type ShotInFlight, type World } from '../../../src/games/basketball/physics'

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
