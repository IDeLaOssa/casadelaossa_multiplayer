import { afterEach, describe, expect, it, vi } from 'vitest'
import { PUCK_MAX_SPEED, WIN_GOALS, winGoals } from '../../../src/games/airhockey/config'
import { initialWorld, step } from '../../../src/games/airhockey/physics'

afterEach(() => {
  vi.unstubAllEnvs()
  localStorage.clear()
})

describe('velocidad del disco', () => {
  it('PUCK_MAX_SPEED es 1150 u/s', () => {
    expect(PUCK_MAX_SPEED).toBe(1150)
  })
})

describe('goles para ganar', () => {
  it('WIN_GOALS es 7 y es lo que vale sin nada más', () => {
    expect(WIN_GOALS).toBe(7)
    expect(winGoals()).toBe(7)
  })

  it('en modo emuladores lee localStorage["ah-win-goals"]', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    localStorage.setItem('ah-win-goals', '1')
    expect(winGoals()).toBe(1)
  })

  it('fuera de modo emuladores ignora localStorage["ah-win-goals"]', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    localStorage.setItem('ah-win-goals', '1')
    expect(winGoals()).toBe(WIN_GOALS)
  })

  it('un valor no válido deja WIN_GOALS', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    for (const v of ['0', '-2', 'abc', '1.5', '']) {
      localStorage.setItem('ah-win-goals', v)
      expect(winGoals()).toBe(WIN_GOALS)
    }
  })

  it('la física termina la partida con el primer gol si ah-win-goals es 1', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    localStorage.setItem('ah-win-goals', '1')
    const w = initialWorld()
    w.pauseMs = 0
    w.puck = { x: 250, y: 5, vx: 0, vy: -1200 }
    let world = w
    for (let i = 0; i < 10 && !world.over; i++) world = step(world, { host: w.mallets.host, guest: w.mallets.guest }, 1 / 60).world
    expect(world.score.host).toBe(1)
    expect(world.over).toBe('host')
  })
})
