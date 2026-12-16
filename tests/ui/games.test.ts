import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  users: null as null | ((list: unknown[]) => void),
  presence: null as null | ((m: Record<string, string>) => void),
  active: null as null | ((list: unknown[]) => void),
  flow: vi.fn(),
  navigate: vi.fn(),
  un: { users: vi.fn(), presence: vi.fn(), active: vi.fn() },
}))
vi.mock('../../src/core/users', async () => {
  const actual = await vi.importActual<typeof import('../../src/core/users')>('../../src/core/users')
  return {
    ratingOf: actual.ratingOf,
    watchUsers: (cb: (l: unknown[]) => void) => {
      h.users = cb
      return h.un.users
    },
  }
})
vi.mock('../../src/core/presence', () => ({
  watchPresence: (cb: (m: Record<string, string>) => void) => {
    h.presence = cb
    return h.un.presence
  },
}))
vi.mock('../../src/core/matches', () => ({
  watchActiveMatches: (_uid: string, cb: (l: unknown[]) => void) => {
    h.active = cb
    return h.un.active
  },
}))
vi.mock('../../src/ui/components/outgoing-challenge', () => ({ startChallengeFlow: h.flow }))
vi.mock('../../src/ui/router', async () => {
  const actual = await vi.importActual<typeof import('../../src/ui/router')>('../../src/ui/router')
  return { ...actual, navigate: h.navigate }
})

import { render } from '../../src/ui/screens/games'

const rating = (elo: number, games: number): Rating => ({ elo, games, wins: games, losses: 0, draws: 0 })
const u = (uid: string, name: string, ratings: Record<string, Rating> = {}): UserDoc =>
  ({ uid, name, avatar: null, ratings }) as unknown as UserDoc

const people = [
  u('me', 'Iñigo', { chess: rating(1300, 9) }),
  u('ana', 'Ana'),
  u('bea', 'Bea'),
  u('luis', 'Luis'),
]
const presence = { me: 'online', ana: 'online', bea: 'online', luis: 'playing' }

describe('pantalla Juegos', () => {
  let root: HTMLDivElement
  let stop: () => void
  beforeEach(() => {
    h.users = h.presence = h.active = null
    h.flow.mockReset().mockReturnValue(() => {})
    h.navigate.mockReset()
    Object.values(h.un).forEach((f) => f.mockReset())
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })
  const mount = (game?: string): void => {
    stop = render(root, { uid: 'me', game })
    h.users!(people)
    h.presence!(presence)
  }
  const q = <T extends Element = HTMLElement>(sel: string): T => root.querySelector<T>(sel) as T
  const pos = (): string => q('.jc-pos').textContent ?? ''
  const key = (k: string): void => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k }))
  }
  const swipe = (from: number, to: number): void => {
    const stage = q('.jc-stage')
    stage.dispatchEvent(new MouseEvent('pointerdown', { clientX: from, bubbles: true }))
    stage.dispatchEvent(new MouseEvent('pointerup', { clientX: to, bubbles: true }))
  }

  it('estado inicial: sin juego, con juego válido y con juego inválido', () => {
    mount()
    expect(q('.jc-name').textContent).toBe('Ajedrez')
    expect(pos()).toBe('JUEGO 1 DE 7')
    stop()
    mount('billiards')
    expect(q('.jc-name').textContent).toBe('Billar')
    expect(pos()).toBe('JUEGO 6 DE 7')
    stop()
    mount('nope')
    expect(q('.jc-name').textContent).toBe('Ajedrez')
    stop()
  })

  it('flechas: › avanza y ‹ desde el primero va al séptimo; cada cambio navega con replace', () => {
    mount()
    q('button[aria-label="Juego siguiente"]').click()
    expect(pos()).toBe('JUEGO 2 DE 7')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/futsal', { replace: true })
    q('button[aria-label="Juego anterior"]').click()
    q('button[aria-label="Juego anterior"]').click()
    expect(pos()).toBe('JUEGO 7 DE 7')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/cardsoccer', { replace: true })
    stop()
  })

  it('teclado, miniatura y región aria-live', () => {
    mount()
    key('ArrowRight')
    expect(pos()).toBe('JUEGO 2 DE 7')
    key('ArrowLeft')
    key('ArrowLeft')
    expect(pos()).toBe('JUEGO 7 DE 7')
    root.querySelectorAll<HTMLButtonElement>('.jc-thumb')[3].click()
    expect(pos()).toBe('JUEGO 4 DE 7')
    expect(q('.jc-thumb.is-sel').getAttribute('aria-label')).toBe('Carreras')
    expect(q('[aria-live]').textContent).toBe('Carreras')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/racing', { replace: true })
    stop()
  })

  it('cifras: ELO, partidas y rivales libres; sin partidas, «—»', () => {
    mount()
    const figs = [...root.querySelectorAll('.jc-fig')].map((f) => f.textContent)
    expect(figs).toEqual(['1300TU ELO', '9PARTIDAS', '2RIVALES LIBRES'])
    stop()
    mount('billiards')
    expect(q('.jc-fig-val').textContent).toBe('—')
    expect(q('.jc-fig:nth-child(2) .jc-fig-val').textContent).toBe('0')
    stop()
  })

  it('un juego sin módulo muestra PRÓXIMAMENTE desactivado', () => {
    mount('futsal')
    const b = q<HTMLButtonElement>('.jc-play')
    expect(b.textContent).toBe('PRÓXIMAMENTE')
    expect(b.disabled).toBe(true)
    stop()
  })

  it('JUGAR abre el selector con los libres y elegir a uno inicia el reto con el juego', () => {
    mount()
    q('.jc-play').click()
    const dialog = document.querySelector('dialog.jc-modal')!
    const names = [...dialog.querySelectorAll('.jc-friend .mf-name')].map((e) => e.textContent)
    expect(names).toEqual(['Ana', 'Bea'])
    dialog.querySelectorAll<HTMLButtonElement>('.jc-friend')[1].click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: expect.objectContaining({ uid: 'bea' }), game: 'chess' })
    // Un reto normal no es revancha: el título será «Retar a …», no «Revancha».
    expect(h.flow.mock.calls[0][0].rematch).toBeUndefined()
    expect(document.querySelector('dialog.jc-modal')).toBeNull()
    stop()
  })

  it('sin nadie libre, lo dice', () => {
    mount()
    h.presence!({ me: 'online' })
    q('.jc-play').click()
    expect(document.querySelector('dialog.jc-modal')!.textContent).toContain('No hay nadie libre ahora mismo')
    stop()
  })

  it('con una partida mía en curso, JUGAR se desactiva con title', () => {
    mount()
    h.active!([{ id: 'm1' }])
    const b = q<HTMLButtonElement>('.jc-play')
    expect(b.disabled).toBe(true)
    expect(b.title).toContain('partida en curso')
    h.active!([])
    expect(q<HTMLButtonElement>('.jc-play').disabled).toBe(false)
    stop()
  })

  it('deslizar 60 px a la izquierda avanza; 20 px no hace nada', () => {
    mount()
    swipe(200, 140)
    expect(pos()).toBe('JUEGO 2 DE 7')
    swipe(200, 180)
    expect(pos()).toBe('JUEGO 2 DE 7')
    swipe(100, 170)
    expect(pos()).toBe('JUEGO 1 DE 7')
    stop()
  })

  it('al desmontar quita el teclado, los oyentes y el selector', () => {
    mount()
    q('.jc-play').click()
    stop()
    expect(document.querySelector('dialog.jc-modal')).toBeNull()
    expect(h.un.users).toHaveBeenCalled()
    expect(h.un.presence).toHaveBeenCalled()
    expect(h.un.active).toHaveBeenCalled()
    h.navigate.mockClear()
    key('ArrowRight')
    expect(h.navigate).not.toHaveBeenCalled()
  })
})
