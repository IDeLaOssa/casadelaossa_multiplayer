import { describe, expect, it } from 'vitest'
import type { FsView } from '../../../src/games/futsal/controller'
import { FIELD_H, FIELD_W, PLAYER_R } from '../../../src/games/futsal/config'
import { initialWorld } from '../../../src/games/futsal/physics'
import { startFutsalPractice } from '../../../src/games/futsal/practice'
import { fakeClock, fakeInput } from '../court/fake-clock'

function start(world?: ReturnType<typeof initialWorld>) {
  const clock = fakeClock()
  const inp = fakeInput()
  const views: FsView[] = []
  const ctl = startFutsalPractice(inp.input, (v) => views.push(v), clock, { world })
  ctl.ready()
  return { clock, inp, ctl, last: () => views[views.length - 1]! }
}

describe('entrenamiento de fútbol sala', () => {
  it('un tick: el balón en mis pies, sin rival en el campo y con el portero rival', () => {
    const t = start()
    t.clock.run(17)
    const w = t.last().world
    expect(w.owner).toBe('host')
    expect(w.players.guest.x).toBeLessThan(-1000)
    expect(t.last()).toMatchObject({ mySide: 'host', waiting: false })
  })

  it('no hay final: el reloj no corre', () => {
    const t = start()
    t.clock.run(10 * 60_000)
    expect(t.last().world.over).toBeNull()
  })

  it('el balón vuelve a los pies 1,5 s después de perderlo', () => {
    const t = start()
    t.inp.set('action1', 1)
    t.clock.run(100)
    t.inp.set('action1', 0)
    // Un chute a media altura que el portero para o que se va: en cualquier caso, ya no es mío.
    t.clock.run(50)
    expect(t.last().world.owner).toBeNull()
    // Me aparto para no recogerlo yo.
    t.inp.set('moveX', -1)
    t.inp.set('moveY', 1)
    t.clock.run(1200)
    expect(t.last().world.owner).toBeNull()
    t.clock.run(400)
    expect(t.last().world.owner).toBe('host')
  })

  it('un gol cuenta, se anuncia y el balón vuelve a los 1,5 s', () => {
    const w = initialWorld()
    // Balón suelto a punto de entrar en la portería rival, lejos del portero.
    w.ball = { x: FIELD_W / 2 + 60, y: 30, vx: 0, vy: -900 }
    w.keepers.guest = { x: FIELD_W / 2 - 100, vx: 0 }
    w.pauseMs = 0
    w.owner = null
    const t = start(w)
    t.clock.run(100)
    expect(t.last().world.score.host).toBe(1)
    expect(t.last().lastGoal).toEqual({ n: 1, by: 'host' })
    t.clock.run(1600)
    const after = t.last().world
    expect(after.owner).toBe('host')
    const p = after.players.host
    expect(Math.hypot(after.ball.x - p.x, after.ball.y - p.y)).toBeLessThan(PLAYER_R * 3)
    expect(p.y).toBeLessThan(FIELD_H)
  })

  it('parar corta el bucle', () => {
    const t = start()
    t.ctl.stop()
    expect(t.clock.listeners()).toBe(0)
  })
})
