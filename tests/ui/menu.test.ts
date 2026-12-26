import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Timestamp } from 'firebase/firestore'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  // El menú y su rótulo escuchan los usuarios por separado.
  usersCbs: [] as Array<(list: unknown[]) => void>,
  presence: null as null | ((m: Record<string, string>) => void),
  active: null as null | ((list: unknown[]) => void),
  photo: null as null | ((d: string | null) => void),
  matchesOf: vi.fn(),
  flow: vi.fn(),
  card: vi.fn(),
  cardHandle: { update: vi.fn(), destroy: vi.fn() },
  un: {
    users: vi.fn(),
    presence: vi.fn(),
    active: vi.fn(),
    photo: vi.fn(),
    recent: vi.fn(),
  },
}))
vi.mock('../../src/core/users', async () => {
  const actual = await vi.importActual<typeof import('../../src/core/users')>('../../src/core/users')
  return {
    rankings: actual.rankings,
    watchUsers: (cb: (l: unknown[]) => void) => {
      h.usersCbs.push(cb)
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
  listMatchesOf: h.matchesOf,
  watchRecentMatches: () => h.un.recent,
}))
vi.mock('../../src/core/menu-photo', () => ({
  watchMenuPhoto: (cb: (d: string | null) => void) => {
    h.photo = cb
    return h.un.photo
  },
}))
vi.mock('../../src/ui/components/tournament-card', () => ({
  mountTournamentCard: h.card,
}))
vi.mock('../../src/ui/components/outgoing-challenge', () => ({ startChallengeFlow: h.flow }))

import { resetMenuPhotoCache } from '../../src/ui/menu-photo-cache'
import { render } from '../../src/ui/screens/menu'

const rating = (elo: number): Rating => ({ elo, games: 5, wins: 3, losses: 2, draws: 0 })
const AVATAR = { skin: 0, hair: 0, hairColor: '#000', shirt: '#fff', shorts: '#000', number: 23, shoes: 0 }
const u = (uid: string, name: string, elo?: number): UserDoc =>
  ({ uid, name, avatar: AVATAR, ratings: elo === undefined ? {} : { chess: rating(elo) } }) as unknown as UserDoc
const ts = (n: number) => ({ toMillis: () => n }) as unknown as Timestamp
const won = (n: number) =>
  ({
    id: `w${n}`,
    game: 'chess',
    players: ['me', 'ana'],
    status: 'applied',
    reports: { me: { winner: 'me', reason: 'normal' }, ana: { winner: 'me', reason: 'normal' } },
    eloDelta: { me: 10, ana: -10 },
    finishedAt: ts(1000 + n),
  })
const emitUsers = (list: unknown[]): void => h.usersCbs.forEach((cb) => cb(list))
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const people = [
  u('me', 'Mario Pérez Soto', 1300),
  u('ana', 'Ana', 1400),
  u('bea', 'Bea'),
  u('luis', 'Luis', 1250),
  u('marta', 'Marta', 1100),
  u('zoe', 'Zoe'),
]
const presence = { me: 'online', zoe: 'online', ana: 'online', luis: 'playing', marta: 'offline' }

describe('Grupo (álbum de cromos)', () => {
  let root: HTMLDivElement
  let stop: () => void
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    resetMenuPhotoCache()
    h.usersCbs.length = 0
    h.presence = h.active = h.photo = null
    h.matchesOf.mockReset().mockResolvedValue([])
    h.card.mockReset().mockReturnValue(h.cardHandle)
    h.cardHandle.update.mockReset()
    h.cardHandle.destroy.mockReset()
    h.flow.mockReset().mockReturnValue(() => {})
    Object.values(h.un).forEach((f) => f.mockReset())
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })

  const mount = (): void => {
    stop = render(root, { uid: 'me' })
    emitUsers(people)
    h.presence!(presence)
  }
  const q = <T extends Element = HTMLElement>(sel: string): T => root.querySelector<T>(sel) as T

  const cells = () => [...root.querySelectorAll('.album-cell')]
  const cellOf = (name: string) => cells().find((c) => c.querySelector('.sticker-name')!.textContent === name)!
  const challengers = () => [...root.querySelectorAll<HTMLButtonElement>('.album-page button')]

  it('un cromo por persona: el mío primero y después libre → jugando → desconectado', () => {
    mount()
    expect(cells().map((c) => c.querySelector('.sticker-name')!.textContent)).toEqual(['Mario', 'Ana', 'Zoe', 'Luis', 'Bea', 'Marta'])
    expect(q('.album-count').textContent).toBe('4 de 6 aquí')
    expect(q('.album-count').getAttribute('href')).toBe('#/amigos')
  })

  it('no pinta cromos hasta conocer usuarios y presencia', () => {
    stop = render(root, { uid: 'me' })
    emitUsers(people)
    expect(cells()).toHaveLength(0)
    h.presence!(presence)
    expect(cells()).toHaveLength(6)
  })

  it('solo los libres son botones y retan sin fijar el juego', () => {
    mount()
    expect(challengers().map((b) => b.getAttribute('aria-label'))).toEqual(['Retar a Ana', 'Retar a Zoe'])
    challengers()[1].click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: people[5] })
    expect(h.flow.mock.calls[0][0]).not.toHaveProperty('game')
  })

  it('jugando lleva la banda; desconectado es un hueco con el dorsal; los dos enlazan al perfil', () => {
    mount()
    expect(cellOf('Luis').querySelector('.sticker-band')!.textContent).toBe('Jugando')
    expect(cellOf('Luis').querySelector('a')!.getAttribute('href')).toBe('#/profile/luis')
    expect(cellOf('Marta').querySelector('.is-offline .sticker-slot')!.textContent).toBe('23')
    expect(cellOf('Marta').textContent).toContain('No está')
    expect(cellOf('Marta').querySelector('a')!.getAttribute('href')).toBe('#/profile/marta')
  })

  it('con una partida mía en curso no se puede retar y se explica a la vista', () => {
    mount()
    expect(q('.album-hint').textContent).toBe('Toca un cromo para retar')
    h.active!([{ id: 'm1' }])
    expect(challengers()).toHaveLength(2)
    for (const b of challengers()) {
      expect(b.disabled).toBe(true)
      expect(b.getAttribute('title')).toBeTruthy()
    }
    expect(q('.album-hint').textContent).toBe('Termina tu partida para poder retar')
    h.active!([])
    expect(challengers().every((b) => !b.disabled)).toBe(true)
  })

  it('sin nadie libre lo dice', () => {
    stop = render(root, { uid: 'me' })
    emitUsers(people)
    h.presence!({ me: 'online' })
    expect(q('.album-hint').textContent).toBe('No hay nadie libre ahora')
  })

  it('brilla solo el cromo del n.º 1 del global', () => {
    mount()
    expect([...root.querySelectorAll('.is-foil .sticker-name')].map((e) => e.textContent)).toEqual(['Ana'])
    emitUsers([u('me', 'Mario'), u('ana', 'Ana')])
    expect(root.querySelector('.is-foil')).toBeNull()
  })

  it('mi cromo: enlace a mi perfil, ELO global y racha desde 2', async () => {
    h.matchesOf.mockResolvedValue([won(1), won(2), won(3)])
    mount()
    expect(q('.sticker-me').getAttribute('href')).toBe('#/profile/me')
    expect(q('.sticker-me .sticker-elo').textContent).toBe('1300')
    await flush()
    expect(q('.sticker-streak').textContent).toBe('Racha de 3')
  })

  it('mi cromo: sin ELO global muestra «—» y una sola victoria no es racha', async () => {
    h.matchesOf.mockResolvedValue([won(1)])
    stop = render(root, { uid: 'me' })
    emitUsers([u('me', 'Mario')])
    h.presence!({ me: 'online' })
    await flush()
    expect(q('.sticker-me .sticker-elo').textContent).toBe('—')
    expect(root.querySelector('.sticker-streak')).toBeNull()
  })

  it('dos personas con el mismo nombre de pila se distinguen por el apellido', () => {
    stop = render(root, { uid: 'me' })
    emitUsers([u('me', 'Mario Pérez'), u('x', 'Ana Ruiz'), u('y', 'Ana Gil')])
    h.presence!({})
    expect(cells().map((c) => c.querySelector('.sticker-name')!.textContent)).toEqual(['Mario', 'Ana G.', 'Ana R.'])
  })

  it('los cinco juegos enlazan cada uno a su ficha', () => {
    mount()
    expect([...root.querySelectorAll('.album-games a')].map((a) => a.getAttribute('href'))).toEqual(
      ['chess', 'futsal', 'basketball', 'racing', 'airhockey'].map((g) => `#/juegos/${g}`),
    )
  })

  it('la foto del grupo sale cuando existe; al volver, al instante y sin suscribir otra vez', () => {
    mount()
    expect(q('.album-photo').hidden).toBe(true)
    h.photo!('data:image/jpeg;base64,QUJD')
    expect(q('.album-photo').hidden).toBe(false)
    stop()
    const first = h.photo
    mount()
    expect(h.photo).toBe(first)
    expect(q('.album-photo img').getAttribute('src')).toContain('QUJD')
    h.photo!(null)
    expect(q('.album-photo').hidden).toBe(true)
  })

  describe('aviso de instalar', () => {
    const SAFARI =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
    beforeEach(() => localStorage.removeItem('install-hint-dismissed'))
    afterEach(() => vi.restoreAllMocks())

    it('no sale fuera de Safari de iPhone', () => {
      mount()
      expect(root.querySelector('.install-hint')).toBeNull()
    })

    it('sale en Safari de iPhone y al cerrarlo no vuelve', () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI)
      mount()
      expect(q('.install-hint').textContent).toContain('Instálala: Compartir → Añadir a pantalla de inicio')
      q<HTMLButtonElement>('.install-hint-close').click()
      expect(root.querySelector('.install-hint')).toBeNull()
      expect(localStorage.getItem('install-hint-dismissed')).toBe('1')
      stop()
      mount()
      expect(root.querySelector('.install-hint')).toBeNull()
    })
  })

  it('la limpieza se da de baja de todo', () => {
    mount()
    stop()
    for (const [name, f] of Object.entries(h.un)) {
      // La foto va por una suscripción compartida que sobrevive al menú (no se vuelve a descargar).
      if (name === 'photo') expect(f).not.toHaveBeenCalled()
      else if (name !== 'recent') expect(f).toHaveBeenCalled()
    }
    expect(h.un.users).toHaveBeenCalledTimes(h.usersCbs.length)
  })

  it('tarjeta del torneo: antes de los cromos, al día con usuarios, presencia y partida en curso', () => {
    mount()
    expect(h.card).toHaveBeenCalledWith(q('.menu-tournament'), expect.objectContaining({ uid: 'me' }))
    expect(q('.menu-tournament').nextElementSibling!.classList.contains('album')).toBe(true)
    emitUsers(people)
    h.presence!(presence)
    h.active!([{ id: 'x' }])
    expect(h.cardHandle.update).toHaveBeenCalledWith({ users: people })
    expect(h.cardHandle.update).toHaveBeenCalledWith({ presence })
    expect(h.cardHandle.update).toHaveBeenCalledWith({ busy: true })
    stop()
    expect(h.cardHandle.destroy).toHaveBeenCalled()
  })
})
