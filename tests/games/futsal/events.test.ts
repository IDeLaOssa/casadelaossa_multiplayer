import { describe, expect, it } from 'vitest'
import { BALL_R, FIELD_H, FIELD_W, GOAL_W } from '../../../src/games/futsal/config'
import type { FsView } from '../../../src/games/futsal/controller'
import { matchEvents } from '../../../src/games/futsal/events'
import { drift, initialWorld } from '../../../src/games/futsal/physics'

const POST = (FIELD_W - GOAL_W) / 2
const view = (f: (w: FsView['world']) => void = () => {}, extra: Partial<FsView> = {}): FsView => {
  const world = initialWorld()
  f(world)
  return { world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: null, aim: null, ...extra }
}
const loose = (b: { x: number; y: number; vx: number; vy: number }) => view((w) => { w.owner = null; w.ball = b })

describe('matchEvents', () => {
  it('sin fotograma anterior o sin cambios no pasa nada', () => {
    expect(matchEvents(null, view())).toEqual([])
    expect(matchEvents(view(), view())).toEqual([])
  })

  it('gol: en la portería que encaja, a la altura por la que iba el balón', () => {
    const before = loose({ x: 260, y: 30, vx: 0, vy: -500 })
    const after = view(undefined, { lastGoal: { n: 1, by: 'host' } })
    expect(matchEvents(before, after)).toEqual([{ kind: 'goal', by: 'host', at: { x: 260, y: 0 } }])
    const other = matchEvents(loose({ x: 20, y: 500, vx: 0, vy: 0 }), view(undefined, { lastGoal: { n: 1, by: 'guest' } }))
    expect(other).toEqual([{ kind: 'goal', by: 'guest', at: { x: POST, y: FIELD_H } }])
    expect(matchEvents(after, after)).toEqual([])
  })

  it('robo: el balón pasa directamente de un jugador al otro', () => {
    const a = view((w) => { w.owner = 'host' })
    const b = view((w) => { w.owner = 'guest' })
    expect(matchEvents(a, b)).toMatchObject([{ kind: 'steal', by: 'guest' }])
    expect(matchEvents(view(), b)).toEqual([])
    expect(matchEvents(a, view())).toEqual([])
  })

  it('poste: el balón suelto rebota junto a él', () => {
    let ball = { x: POST, y: 45, vx: 0, vy: -700 }
    let posts = 0
    for (let i = 0; i < 12; i++) {
      const next = drift(ball, 1 / 60) as typeof ball
      posts += matchEvents(loose(ball), loose(next)).filter((e) => e.kind === 'post').length
      ball = next
    }
    expect(posts).toBe(1)
    expect(ball.vy).toBeGreaterThan(0)
  })

  it('un rebote en banda lejos de los postes, o un saque, no son poste', () => {
    let ball = { x: FIELD_W - BALL_R - 20, y: 500, vx: 700, vy: 100 }
    for (let i = 0; i < 12; i++) {
      const next = drift(ball, 1 / 60) as typeof ball
      expect(matchEvents(loose(ball), loose(next))).toEqual([])
      ball = next
    }
    expect(matchEvents(loose({ x: POST, y: 12, vx: 0, vy: -700 }), loose({ x: 300, y: 750, vx: 0, vy: 0 }))).toEqual([])
  })
})
