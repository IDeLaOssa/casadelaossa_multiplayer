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
  const pos = (): number => [...root.querySelectorAll('.jc-thumb')].findIndex((b) => b.classList.contains('is-sel')) + 1
  const rivals = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('.jc-rivals button')]
  const picked = (): (string | null)[] => rivals().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('aria-label'))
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
    expect(pos()).toBe(1)
    stop()
    mount('racing')
    expect(q('.jc-name').textContent).toBe('Carreras')
    expect(pos()).toBe(4)
    stop()
    mount('nope')
    expect(q('.jc-name').textContent).toBe('Ajedrez')
    stop()
  })

  it('las flechas del teclado dan la vuelta por los extremos; cada cambio navega con replace', () => {
    mount()
    key('ArrowRight')
    expect(pos()).toBe(2)
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/futsal', { replace: true })
    key('ArrowLeft')
    key('ArrowLeft')
    expect(pos()).toBe(5)
    expect(h.navigate).toHaveBeenLastCalledWith('#/juegos/airhockey', { replace: true })
    stop()
  })

  it('teclado, miniatura y región aria-live', () => {
    mount()
    key('ArrowRight')
    expect(pos()).toBe(2)
    key('ArrowLeft')
    key('ArrowLeft')
    expect(pos()).toBe(5)
    root.querySelectorAll<HTMLButtonElement>('.jc-thumb')[3].click()
    expect(pos()).toBe(4)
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
    expect(pos()).toBe(1)
    expect(h.navigate).not.toHaveBeenCalled()
    stop()
  })

  it('con un diálogo abierto las flechas no cambian de juego', () => {
    mount()
    const other = document.createElement('dialog')
    other.setAttribute('open', '')
    document.body.append(other)
    key('ArrowRight')
    expect(pos()).toBe(1)
    stop()
  })

  it('el rival elegido se mantiene al cambiar de juego y, si se va, pasa al primero libre', () => {
    mount()
    rivals()[1].click()
    key('ArrowRight')
    expect(pos()).toBe(2)
    expect(picked()).toEqual(['Bea'])
    h.presence!({ me: 'online', ana: 'online' })
    expect(picked()).toEqual(['Ana'])
    expect(q('.jc-play').textContent).toBe('Retar a Ana')
    stop()
  })

  it('presencia, usuarios y partidas actualizan en sitio: misma tarjeta y mismo botón de retar', () => {
    mount()
    const card = q('.jc-card')
    const play = q('.jc-play')
    h.presence!({ ...presence, luis: 'online' })
    expect(q('.jc-card')).toBe(card)
    expect(q('.jc-play')).toBe(play)
    expect([q('.jc-elo').textContent, q('.jc-games').textContent, q('.al-note').textContent]).toEqual(['1300', '9 partidas', '3 libres'])
    h.users!([u('me', 'Mario', { chess: rating(1350, 10) }), u('ana', 'Ana')])
    expect(q('.jc-card')).toBe(card)
    expect([q('.jc-elo').textContent, q('.jc-games').textContent, q('.al-note').textContent]).toEqual(['1350', '10 partidas', '1 libre'])
    h.active!([{ id: 'm1' }])
    expect(q('.jc-play')).toBe(play)
    expect((play as HTMLButtonElement).disabled).toBe(true)
    expect(play.title).toContain('partida en curso')
    h.active!([])
    expect((play as HTMLButtonElement).disabled).toBe(false)
    expect(play.title).toBe('')
    // El cambio de juego sí reconstruye la tarjeta.
    key('ArrowRight')
    expect(q('.jc-card')).not.toBe(card)
    stop()
  })

  it('sin partidas en el juego, «—» y lo dice', () => {
    mount('racing')
    expect(q('.jc-elo').textContent).toBe('—')
    expect(q('.jc-games').textContent).toBe('Aún no has jugado')
    stop()
  })

  it('un juego sin módulo muestra Próximamente desactivado', () => {
    // Hoy todos los juegos del catálogo tienen módulo: se quita uno del registro para la prueba.
    const i = games.findIndex((g) => g.id === 'racing')
    const [racing] = games.splice(i, 1)
    try {
      mount('racing')
      const b = q<HTMLButtonElement>('.jc-play')
      expect(b.textContent).toBe('Próximamente')
      expect(b.disabled).toBe(true)
      stop()
    } finally {
      games.splice(i, 0, racing!)
    }
  })

  it('los libres salen como cromos; se elige uno y el botón lo reta en el juego abierto', () => {
    mount()
    expect(rivals().map((b) => b.getAttribute('aria-label'))).toEqual(['Ana', 'Bea'])
    expect(picked()).toEqual(['Ana'])
    rivals()[1].click()
    expect(picked()).toEqual(['Bea'])
    expect(h.flow).not.toHaveBeenCalled()
    expect(q('.jc-play').textContent).toBe('Retar a Bea')
    q('.jc-play').click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: expect.objectContaining({ uid: 'bea' }), game: 'chess' })
    // Un reto normal no es revancha: el título será «Retar a …», no «Revancha».
    expect(h.flow.mock.calls[0][0].rematch).toBeUndefined()
    stop()
  })

  it('al refrescar los rivales el foco se queda en el mismo cromo', () => {
    mount()
    rivals()[1].focus()
    h.presence!({ ...presence, luis: 'online' })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Bea')
    stop()
  })

  it('sin nadie libre, lo dice y no deja retar', () => {
    mount()
    h.presence!({ me: 'online' })
    expect(q('.jc-rivals').textContent).toContain('No hay nadie libre ahora mismo')
    expect(q<HTMLButtonElement>('.jc-play').disabled).toBe(true)
    stop()
  })

  it('con una partida mía en curso, el botón se desactiva con title', () => {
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
    expect(pos()).toBe(2)
    swipe(200, 180)
    expect(pos()).toBe(2)
    swipe(100, 170)
    expect(pos()).toBe(1)
    stop()
  })

  it('«Entrenar» está en los cuatro juegos con entrenamiento y no en el ajedrez', () => {
    mount()
    h.presence!({ me: 'online' })
    const train = () => q<HTMLButtonElement>('.jc-train')
    for (const name of ['Fútbol sala', 'Baloncesto', 'Carreras', 'Air hockey']) {
      q<HTMLButtonElement>(`.jc-thumb[aria-label="${name}"]`).click()
      expect(train().hidden, name).toBe(false)
      expect(train().disabled, name).toBe(false)
      expect(train().textContent).toBe('Entrenar')
    }
    q<HTMLButtonElement>('.jc-thumb[aria-label="Ajedrez"]').click()
    expect(train().hidden).toBe(true)
    stop()
  })

  it('«Entrenar» lleva al entrenamiento del juego, también con una partida en curso', () => {
    mount('futsal')
    h.active!([{ id: 'm1' }])
    h.navigate.mockReset()
    q<HTMLButtonElement>('.jc-train').click()
    expect(h.navigate).toHaveBeenCalledWith('#/entrenar/futsal')
    stop()
  })

  it('al desmontar quita el teclado y los oyentes', () => {
    mount()
    stop()
    expect(h.un.users).toHaveBeenCalled()
    expect(h.un.presence).toHaveBeenCalled()
    expect(h.un.active).toHaveBeenCalled()
    h.navigate.mockClear()
    key('ArrowRight')
    expect(h.navigate).not.toHaveBeenCalled()
  })
})
