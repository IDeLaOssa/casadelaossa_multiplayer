import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PracticeBcView as BcView } from '../../../src/games/basketball/practice'
import { RIM, SHOT_IDEAL_MS } from '../../../src/games/basketball/config'
import { BEST_KEY, startBasketballPractice } from '../../../src/games/basketball/practice'
import { fakeClock, fakeInput } from '../court/fake-clock'

function start() {
  const clock = fakeClock()
  const inp = fakeInput()
  const views: BcView[] = []
  const ctl = startBasketballPractice(inp.input, (v) => views.push(v), clock)
  ctl.ready()
  const last = () => views[views.length - 1]!
  /** Mantiene «Tirar» `ms` y suelta. */
  const shoot = (ms: number) => {
    inp.set('action1', 1)
    clock.run(ms)
    inp.set('action1', 0)
    clock.run(34)
  }
  return { clock, inp, ctl, last, shoot }
}

describe('entrenamiento de baloncesto', () => {
  beforeEach(() => localStorage.clear())

  it('un tick: el balón en mis manos y sin defensor', () => {
    const t = start()
    t.clock.run(17)
    expect(t.last().world.owner).toBe('host')
    expect(t.last().world.players.guest.x).toBeLessThan(-1000)
    expect(t.last().practice).toEqual({ streak: 0, best: 0 })
  })

  it('una canasta suma racha, guarda la mejor y el balón vuelve donde estoy', () => {
    const t = start()
    t.clock.run(17)
    const at = { ...t.last().world.players.host }
    t.shoot(SHOT_IDEAL_MS)
    expect(t.last().world.shot).not.toBeNull()
    t.clock.run(4000)
    expect(t.last().practice).toEqual({ streak: 1, best: 1 })
    expect(t.last().lastBasket?.by).toBe('host')
    expect(localStorage.getItem(BEST_KEY)).toBe('1')
    const w = t.last().world
    expect(w.owner).toBe('host')
    expect(w.mustClear).toBeNull()
    expect(w.over).toBeNull()
    expect(w.players.host.x).toBeCloseTo(at.x, 0)
    expect(w.players.host.y).toBeCloseTo(at.y, 0)
  })

  it('la racha no llega a ningún final (más de los puntos de una partida)', () => {
    const t = start()
    for (let i = 0; i < 8; i++) {
      t.shoot(SHOT_IDEAL_MS)
      t.clock.run(4000)
    }
    expect(t.last().practice!.streak).toBe(8)
    expect(t.last().world.over).toBeNull()
  })

  it('un fallo corta la racha, la mejor se queda y el balón vuelve', () => {
    localStorage.setItem(BEST_KEY, '5')
    const t = start()
    t.clock.run(17)
    expect(t.last().practice!.best).toBe(5)
    // Soltar muy pronto (pasado el tiempo de finta): casi siempre falla; se repite hasta que falle.
    t.shoot(SHOT_IDEAL_MS)
    t.clock.run(4000)
    let failed = false
    for (let i = 0; i < 6 && !failed; i++) {
      t.shoot(220)
      t.clock.run(4000)
      failed = t.last().practice!.streak === 0
    }
    expect(failed).toBe(true)
    expect(t.last().practice!.best).toBe(5)
    expect(t.last().world.owner).toBe('host')
    expect(t.last().world.mustClear).toBeNull()
  })

  it('sin almacenamiento sigue funcionando', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('no')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('no')
    })
    const t = start()
    t.shoot(SHOT_IDEAL_MS)
    t.clock.run(4000)
    expect(t.last().practice).toEqual({ streak: 1, best: 1 })
    get.mockRestore()
    set.mockRestore()
  })

  it('entrando al aro hay bandeja o mate', () => {
    const t = start()
    t.inp.set('moveX', 1)
    for (let i = 0; i < 300 && Math.hypot(RIM.x - (t.last()?.world.players.host.x ?? 0), RIM.y - (t.last()?.world.players.host.y ?? 0)) > 110; i++) t.clock.run(17)
    t.inp.set('action1', 1)
    t.clock.run(34)
    expect(['layup', 'dunk']).toContain(t.last().world.shot?.kind)
  })
})
