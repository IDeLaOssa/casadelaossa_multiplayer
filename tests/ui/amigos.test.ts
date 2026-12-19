import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  users: null as null | ((list: unknown[]) => void),
  presence: null as null | ((m: Record<string, string>) => void),
  active: null as null | ((list: unknown[]) => void),
  flow: vi.fn(),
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

import { render } from '../../src/ui/screens/amigos'

const rating = (elo: number, games: number): Rating => ({ elo, games, wins: games, losses: 0, draws: 0 })
const u = (uid: string, name: string, ratings: Record<string, Rating> = {}): UserDoc =>
  ({ uid, name, avatar: null, ratings }) as unknown as UserDoc

const people = [
  u('me', 'Mario', { chess: rating(1300, 9) }),
  u('zoe', 'Zoe', { chess: rating(1250, 4) }),
  u('ana', 'Ana', { chess: rating(1100, 2) }),
  u('luis', 'Luis'),
  u('bea', 'Bea'),
]
const presence = { me: 'online', zoe: 'online', ana: 'online', luis: 'playing' }

describe('pantalla Amigos', () => {
  let root: HTMLDivElement
  let stop: () => void
  beforeEach(() => {
    h.users = h.presence = h.active = null
    h.flow.mockReset().mockReturnValue(() => {})
    Object.values(h.un).forEach((f) => f.mockReset())
    root = document.createElement('div')
    document.body.replaceChildren(root)
    stop = render(root, { uid: 'me' })
    h.users!(people)
    h.presence!(presence)
  })
  const all = <T extends Element = HTMLElement>(sel: string): T[] => [...root.querySelectorAll<T>(sel)]
  const card = (name: string): HTMLElement => all('.am-card').find((c) => c.querySelector('.am-name')?.textContent === name)!

  it('chips: uno por juego, solo los que tienen módulo activos y el primero elegido', () => {
    const chips = all<HTMLButtonElement>('.am-chip')
    expect(chips).toHaveLength(5)
    expect(chips.filter((c) => !c.disabled).map((c) => c.textContent)).toEqual(['Ajedrez', 'Fútbol sala', 'Baloncesto', 'Carreras', 'Air hockey'])
    expect(chips[0].getAttribute('aria-pressed')).toBe('true')
    expect(chips.filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
  })

  it('tarjetas: una por amigo en el orden de sortFriends, con estado y ELO', () => {
    expect(all('.am-name').map((e) => e.textContent)).toEqual(['Ana', 'Zoe', 'Luis', 'Bea'])
    expect(card('Ana').querySelector('.am-state')!.textContent).toBe('Conectado · libre')
    expect(card('Luis').querySelector('.am-state')!.textContent).toBe('Jugando')
    expect(card('Bea').querySelector('.am-state')!.textContent).toBe('Desconectado')
    expect(card('Zoe').querySelector('.am-elo')!.textContent).toBe('ELO 1250')
    expect(card('Luis').querySelector('.am-elo')!.textContent).toBe('ELO —')
  })

  it('los desconectados llevan .is-off y los demás no', () => {
    expect(card('Bea').classList.contains('is-off')).toBe(true)
    expect(card('Ana').classList.contains('is-off')).toBe(false)
    expect(card('Luis').classList.contains('is-off')).toBe(false)
  })

  it('«Retar a Ajedrez» solo en libres y arranca el reto con el juego', () => {
    expect(all('.am-retar').map((b) => b.textContent)).toEqual(['Retar a Ajedrez', 'Retar a Ajedrez'])
    expect(card('Luis').querySelector('.am-retar')).toBeNull()
    expect(card('Bea').querySelector('.am-retar')).toBeNull()
    card('Zoe').querySelector<HTMLButtonElement>('.am-retar')!.click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: expect.objectContaining({ uid: 'zoe' }), game: 'chess' })
    // Un reto normal no es revancha: el título será «Retar a …», no «Revancha».
    expect(h.flow.mock.calls[0][0].rematch).toBeUndefined()
  })

  it('los botones Retar llevan aria-label con el nombre del amigo y el juego', () => {
    expect(card('Zoe').querySelector('.am-retar')!.getAttribute('aria-label')).toBe('Retar a Zoe a Ajedrez')
    expect(card('Ana').querySelector('.am-retar')!.getAttribute('aria-label')).toBe('Retar a Ana a Ajedrez')
  })

  it('la animación de entrada solo vale hasta animationend: reordenar no la reinicia', () => {
    const ana = card('Ana')
    expect(ana.classList.contains('is-new')).toBe(true)
    ana.dispatchEvent(new Event('animationend'))
    expect(ana.classList.contains('is-new')).toBe(false)
    // Zoe pasa a jugando: Ana sube o baja de sitio y se repinta; la clase no vuelve.
    h.presence!({ ...presence, ana: 'offline' })
    expect(card('Ana').classList.contains('is-new')).toBe(false)
    expect(card('Zoe').classList.contains('is-new')).toBe(true)
  })

  it('con una partida mía en curso, retar se desactiva con title', () => {
    h.active!([{ id: 'm1' }])
    const b = card('Ana').querySelector<HTMLButtonElement>('.am-retar')!
    expect(b.disabled).toBe(true)
    expect(b.title).toContain('partida en curso')
    h.active!([])
    expect(card('Ana').querySelector<HTMLButtonElement>('.am-retar')!.disabled).toBe(false)
  })

  it('una actualización de presencia no rehace las tarjetas ni quita el foco del botón', () => {
    const btn = card('Zoe').querySelector<HTMLButtonElement>('.am-retar')!
    const zoe = card('Zoe')
    btn.focus()
    expect(document.activeElement).toBe(btn)
    h.presence!({ ...presence, luis: 'online', bea: 'online' })
    expect(card('Zoe')).toBe(zoe)
    expect(document.activeElement).toBe(btn)
    expect(card('Luis').querySelector('.am-retar')).not.toBeNull()
    // Si el orden cambia, el botón enfocado sigue enfocado.
    h.presence!({ ...presence, zoe: 'playing' })
    expect(all('.am-name').map((e) => e.textContent)).toEqual(['Ana', 'Luis', 'Zoe', 'Bea'])
    const ana = card('Ana').querySelector<HTMLButtonElement>('.am-retar')!
    ana.focus()
    h.presence!({ ...presence, ana: 'online', zoe: 'online', luis: 'online', bea: 'online' })
    expect(document.activeElement).toBe(card('Ana').querySelector('.am-retar'))
  })

  it('sin amigos no falla y lo dice', () => {
    h.users!([people[0]])
    expect(all('.am-card')).toHaveLength(0)
    expect(root.textContent).toContain('Aún no hay amigos')
  })

  it('al desmontar se cancelan las tres suscripciones', () => {
    stop()
    expect(h.un.users).toHaveBeenCalled()
    expect(h.un.presence).toHaveBeenCalled()
    expect(h.un.active).toHaveBeenCalled()
  })
})
