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
import { games } from '../../src/games/registry'

const rating = (elo: number, games: number): Rating => ({ elo, games, wins: games, losses: 0, draws: 0 })
const u = (uid: string, name: string, ratings: Record<string, Rating> = {}): UserDoc =>
  ({ uid, name, avatar: null, ratings }) as unknown as UserDoc

const people = [
  u('me', 'Mario', { chess: rating(1300, 9) }),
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
  const key = (k: string, init: KeyboardEventInit = {}): void => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true, ...init }))
  }
  const swipe = (from: number, to: number): void => {
    const stage = q('.jc-stage')
    stage.dispatchEvent(new MouseEvent('pointerdown', { clientX: from, bubbles: true }))
    stage.dispatchEvent(new MouseEvent('pointerup', { clientX: to, bubbles: true }))
  }

  it('estado inicial: sin juego, con juego válido y con juego inválido', () => {
    mount()
    expect(q('.jc-name').textContent).toBe('Ajedrez')
    expect(pos()).toBe('JUEGO 1 DE 5')
    stop()
    mount('racing')
    expect(q('.jc-name').textContent).toBe('Carreras')
    expect(pos()).toBe('JUEGO 4 DE 5')
    stop()
    mount('nope')
    expect(q('.jc-name').textContent).toBe('Ajedrez')
    stop()
  })

  it('flechas: › avanza y ‹ desde el primero va al quinto; cada cambio navega con replace', () => {
    mount()
    q('button[aria-label="Juego siguiente"]').click()
    expect(pos()).toBe('JUEGO 2 DE 5')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/futsal', { replace: true })
    q('button[aria-label="Juego anterior"]').click()
    q('button[aria-label="Juego anterior"]').click()
    expect(pos()).toBe('JUEGO 5 DE 5')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/airhockey', { replace: true })
    stop()
  })

  it('teclado, miniatura y región aria-live', () => {
    mount()
    key('ArrowRight')
    expect(pos()).toBe('JUEGO 2 DE 5')
    key('ArrowLeft')
    key('ArrowLeft')
    expect(pos()).toBe('JUEGO 5 DE 5')
    root.querySelectorAll<HTMLButtonElement>('.jc-thumb')[3].click()
    expect(pos()).toBe('JUEGO 4 DE 5')
    expect(q('.jc-thumb.is-sel').getAttribute('aria-label')).toBe('Carreras')
    expect(q('[aria-live]').textContent).toBe('Carreras')
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/racing', { replace: true })
    stop()
  })

  it('las flechas no mueven el carrusel con Alt, Ctrl o Meta, ni con el evento ya cancelado', () => {
    mount()
    key('ArrowRight', { altKey: true })
    key('ArrowRight', { ctrlKey: true })
    key('ArrowLeft', { metaKey: true })
    const prevented = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })
    prevented.preventDefault()
    document.dispatchEvent(prevented)
    expect(pos()).toBe('JUEGO 1 DE 5')
    expect(h.navigate).not.toHaveBeenCalled()
    stop()
  })

  it('con el selector abierto las flechas no mueven el carrusel; con un dialog[open] ajeno tampoco', () => {
    mount()
    q('.jc-play').click()
    expect(document.querySelector('dialog[open]')).not.toBeNull()
    key('ArrowRight')
    expect(pos()).toBe('JUEGO 1 DE 5')
    document.querySelector('dialog')!.remove()
    const other = document.createElement('dialog')
    other.setAttribute('open', '')
    document.body.append(other)
    key('ArrowRight')
    expect(pos()).toBe('JUEGO 1 DE 5')
    stop()
  })

  it('cambiar de juego (miniatura o flecha) cierra el selector abierto', () => {
    mount()
    q('.jc-play').click()
    expect(document.querySelector('dialog.jc-modal')).not.toBeNull()
    q('button[aria-label="Juego siguiente"]').click()
    expect(document.querySelector('dialog.jc-modal')).toBeNull()
    expect(pos()).toBe('JUEGO 2 DE 5')
    stop()
  })

  it('presencia, usuarios y partidas actualizan en sitio: misma tarjeta y mismo botón JUGAR', () => {
    mount()
    const card = q('.jc-card')
    const play = q('.jc-play')
    h.presence!({ ...presence, luis: 'online' })
    expect(q('.jc-card')).toBe(card)
    expect(q('.jc-play')).toBe(play)
    expect([...root.querySelectorAll('.jc-fig')].map((f) => f.textContent)).toEqual(['1300TU ELO', '9PARTIDAS', '3RIVALES LIBRES'])
    h.users!([u('me', 'Mario', { chess: rating(1350, 10) }), u('ana', 'Ana')])
    expect(q('.jc-card')).toBe(card)
    expect([...root.querySelectorAll('.jc-fig')].map((f) => f.textContent)).toEqual(['1350TU ELO', '10PARTIDAS', '1RIVALES LIBRES'])
    h.active!([{ id: 'm1' }])
    expect(q('.jc-play')).toBe(play)
    expect((play as HTMLButtonElement).disabled).toBe(true)
    expect(play.title).toContain('partida en curso')
    h.active!([])
    expect((play as HTMLButtonElement).disabled).toBe(false)
    expect(play.title).toBe('')
    // El cambio de juego sí reconstruye la tarjeta.
    q('button[aria-label="Juego siguiente"]').click()
    expect(q('.jc-card')).not.toBe(card)
    stop()
  })

  it('cifras: ELO, partidas y rivales libres; sin partidas, «—»', () => {
    mount()
    const figs = [...root.querySelectorAll('.jc-fig')].map((f) => f.textContent)
    expect(figs).toEqual(['1300TU ELO', '9PARTIDAS', '2RIVALES LIBRES'])
    stop()
    mount('racing')
    expect(q('.jc-fig-val').textContent).toBe('—')
    expect(q('.jc-fig:nth-child(2) .jc-fig-val').textContent).toBe('0')
    stop()
  })

  it('un juego sin módulo muestra PRÓXIMAMENTE desactivado', () => {
    // Hoy todos los juegos del catálogo tienen módulo: se quita uno del registro para la prueba.
    const i = games.findIndex((g) => g.id === 'racing')
    const [racing] = games.splice(i, 1)
    try {
      mount('racing')
      const b = q<HTMLButtonElement>('.jc-play')
      expect(b.textContent).toBe('PRÓXIMAMENTE')
      expect(b.disabled).toBe(true)
      stop()
    } finally {
      games.splice(i, 0, racing!)
    }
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
    expect(pos()).toBe('JUEGO 2 DE 5')
    swipe(200, 180)
    expect(pos()).toBe('JUEGO 2 DE 5')
    swipe(100, 170)
    expect(pos()).toBe('JUEGO 1 DE 5')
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
