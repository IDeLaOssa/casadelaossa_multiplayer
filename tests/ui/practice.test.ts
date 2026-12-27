import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, PracticeSession } from '../../src/core/contracts'

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  unUsers: vi.fn(),
  users: null as null | ((list: unknown[]) => void),
  practice: vi.fn(),
  destroy: vi.fn(),
  preload: vi.fn(async () => {}),
  matches: vi.fn(),
  setPlaying: vi.fn(),
}))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    h.users = cb
    return h.unUsers
  },
  ratingOf: () => ({ elo: 1234, games: 1 }),
}))
// Nada de partidas ni de «jugando»: si algo de esto se llama, el test falla.
vi.mock('../../src/core/matches', () => new Proxy({}, { get: () => h.matches, has: () => true }))
vi.mock('../../src/core/presence', () => ({ setPlaying: h.setPlaying, watchPresence: () => () => {}, startPresence: () => () => {} }))
vi.mock('../../src/ui/router', async () => {
  const actual = await vi.importActual<typeof import('../../src/ui/router')>('../../src/ui/router')
  return { ...actual, navigate: h.navigate }
})
vi.mock('../../src/games/registry', async () => {
  const { circuitOption } = await import('../../src/games/racing/preview')
  const stub = (id: string, extra: Partial<GameModule> = {}) => ({ id, name: id, mode: 'realtime', mount: vi.fn(), practice: h.practice, preload: h.preload, ...extra })
  const games = [stub('futsal'), stub('racing', { options: [circuitOption] })]
  return { getGame: (id: string) => games.find((g) => g.id === id) }
})

import { render } from '../../src/ui/screens/practice'

const me = { uid: 'me', name: 'Mario', avatar: null }

describe('pantalla de entrenamiento', () => {
  let root: HTMLDivElement
  let stop: () => void
  beforeEach(() => {
    vi.clearAllMocks()
    h.users = null
    h.practice.mockImplementation((container: HTMLElement) => {
      container.append(document.createElement('canvas'))
      return { destroy: h.destroy }
    })
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })
  const mount = (game: string, circuit?: string): void => {
    stop = render(root, { uid: 'me', game, circuit })
    h.users?.([me])
  }
  const session = (): PracticeSession => h.practice.mock.calls.at(-1)![1] as PracticeSession
  const button = (name: string): HTMLButtonElement =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name)!

  it('monta el entrenamiento en la pantalla inmersiva con mis datos, sin partidas ni «jugando»', () => {
    mount('futsal')
    expect(root.querySelector('.screen-match.is-immersive .match-stage canvas')).not.toBeNull()
    expect(h.practice).toHaveBeenCalledTimes(1)
    expect(session().me).toEqual({ uid: 'me', name: 'Mario', avatar: null, elo: 1234 })
    expect(session().options).toEqual({})
    // La lista de usuarios puede llegar otra vez: no se vuelve a montar.
    h.users!([me])
    expect(h.practice).toHaveBeenCalledTimes(1)
    stop()
    expect(h.matches).not.toHaveBeenCalled()
    expect(h.setPlaying).not.toHaveBeenCalled()
  })

  it('el menú ofrece empezar de nuevo y salir', () => {
    mount('futsal')
    button('Menú del entrenamiento').click()
    expect(root.querySelector<HTMLElement>('.match-menu')!.hidden).toBe(false)
    button('Empezar de nuevo').click()
    expect(root.querySelector<HTMLElement>('.match-menu')!.hidden).toBe(true)
    expect(h.destroy).toHaveBeenCalledTimes(1)
    expect(h.practice).toHaveBeenCalledTimes(2)
    expect(root.querySelectorAll('.match-stage canvas').length).toBe(1)
    button('Salir del entrenamiento').click()
    expect(h.navigate).toHaveBeenCalledWith('#/juegos/futsal', { replace: true })
    stop()
  })

  it('salir de la pantalla destruye el juego y la entrada', () => {
    mount('futsal')
    const destroyInput = vi.spyOn(session().input, 'destroy')
    stop()
    expect(h.destroy).toHaveBeenCalledTimes(1)
    expect(destroyInput).toHaveBeenCalled()
    expect(h.unUsers).toHaveBeenCalled()
  })

  it('`exit` de la sesión también sale', () => {
    mount('futsal')
    session().exit()
    expect(h.navigate).toHaveBeenCalledWith('#/juegos/futsal', { replace: true })
    stop()
  })

  it('en carreras se elige antes el circuito con sus tarjetas, sin «Al azar»', () => {
    mount('racing')
    expect(h.practice).not.toHaveBeenCalled()
    const cards = [...root.querySelectorAll<HTMLAnchorElement>('.pr-circuit')]
    expect(cards.map((a) => a.getAttribute('href'))).toContain('#/entrenar/racing/monaco')
    expect(cards).toHaveLength(5)
    expect(cards.every((a) => a.querySelector('.circuit-preview'))).toBe(true)
    expect(root.textContent).not.toContain('Al azar')
    stop()
  })

  it('con el circuito elegido, a la pista', () => {
    mount('racing', 'monaco')
    expect(session().options).toEqual({ circuit: 'monaco' })
    stop()
  })

  it('un circuito desconocido (o «random») vuelve a las tarjetas', () => {
    mount('racing', 'random')
    expect(h.practice).not.toHaveBeenCalled()
    expect(root.querySelectorAll('.pr-circuit')).toHaveLength(5)
    stop()
  })
})
