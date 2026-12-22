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
const u = (uid: string, name: string, elo?: number): UserDoc =>
  ({ uid, name, avatar: null, ratings: elo === undefined ? {} : { chess: rating(elo) } }) as unknown as UserDoc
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

describe('menú inicial', () => {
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

  it('saluda por el nombre de pila', () => {
    mount()
    expect(q('h1').textContent).toBe('Hola, Mario')
  })

  it('¡A jugar!! lleva a Juegos y cuenta juegos y amigos libres', () => {
    mount()
    const play = q<HTMLAnchorElement>('.menu-grid a.tile-play')
    expect(play.getAttribute('href')).toBe('#/juegos')
    expect(play.textContent).toContain('5 JUEGOS · 2 AMIGOS LIBRES')
  })

  it('la foto entra por --photo; sin foto, .no-photo', () => {
    mount()
    const play = q('.tile-play')
    expect(play.classList.contains('no-photo')).toBe(true)
    h.photo!('data:image/jpeg;base64,QUJD')
    expect(play.style.getPropertyValue('--photo')).toContain('data:image/jpeg;base64,QUJD')
    expect(play.classList.contains('no-photo')).toBe(false)
    h.photo!(null)
    expect(play.classList.contains('no-photo')).toBe(true)
    expect(play.style.getPropertyValue('--photo')).toBe('')
  })

  it('Amigos: enlace a #/amigos, orden libre → jugando → desconectado y Retar solo a los libres', () => {
    mount()
    const tile = q('.tile-friends')
    const all = tile.querySelector<HTMLAnchorElement>('a[href="#/amigos"]')!
    expect(all.textContent).toContain('ver todos ›')
    expect(all.textContent).toContain('3 conectados')
    const rows = [...tile.querySelectorAll('li')]
    expect(rows.map((r) => r.querySelector('.mf-name')!.textContent)).toEqual(['Ana', 'Zoe', 'Luis', 'Bea', 'Marta'])
    const retar = [...tile.querySelectorAll('button')]
    expect(retar.map((b) => b.closest('li')!.querySelector('.mf-name')!.textContent)).toEqual(['Ana', 'Zoe'])
    retar[1].click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: people[5] })
    expect(h.flow.mock.calls[0][0]).not.toHaveProperty('game')
  })

  it('con una partida mía en curso, los Retar quedan desactivados con explicación', () => {
    mount()
    h.active!([{ id: 'm1' }])
    const retar = [...q('.tile-friends').querySelectorAll('button')]
    expect(retar).toHaveLength(2)
    for (const b of retar) {
      expect(b.disabled).toBe(true)
      expect(b.getAttribute('title')).toBeTruthy()
    }
    h.active!([])
    expect([...q('.tile-friends').querySelectorAll('button')].every((b) => !b.disabled)).toBe(true)
  })

  it('Clasificación: enlace y podio con los 3 primeros del global', () => {
    mount()
    const tile = q<HTMLAnchorElement>('a.tile-rank')
    expect(tile.getAttribute('href')).toBe('#/rankings')
    const byPos = (p: number) => tile.querySelector(`[data-pos="${p}"] .mini-podium-name`)?.textContent
    expect(byPos(1)).toBe('Ana')
    expect(byPos(2)).toBe('Mario')
    expect(byPos(3)).toBe('Luis')
    expect(tile.querySelectorAll('[data-pos]')).toHaveLength(3)
  })

  it('Clasificación: con menos clasificados, el podio es más corto', () => {
    stop = render(root, { uid: 'me' })
    emitUsers([u('me', 'Mario'), u('ana', 'Ana', 1400)])
    const tile = q('.tile-rank')
    expect(tile.querySelectorAll('[data-pos]')).toHaveLength(1)
    emitUsers([u('me', 'Mario')])
    expect(tile.querySelectorAll('[data-pos]')).toHaveLength(0)
  })

  it('Perfil: enlace, ELO global y racha desde 2', async () => {
    h.matchesOf.mockResolvedValue([won(1), won(2), won(3)])
    mount()
    const tile = q<HTMLAnchorElement>('a.tile-profile')
    expect(tile.getAttribute('href')).toBe('#/profile/me')
    expect(tile.textContent).toContain('1300')
    await flush()
    expect(tile.textContent).toContain('Racha de 3')
  })

  it('Perfil: sin ELO global muestra «—» y sin racha no hay insignia', async () => {
    h.matchesOf.mockResolvedValue([won(1)])
    stop = render(root, { uid: 'me' })
    emitUsers([u('me', 'Mario')])
    await flush()
    const tile = q('.tile-profile')
    expect(tile.querySelector('.mp-elo')!.textContent).toBe('—')
    expect(tile.textContent).not.toContain('Racha')
  })

  it('al volver al menú la foto sale al instante, sin suscribir otra vez', () => {
    mount()
    h.photo!('data:image/jpeg;base64,QUJD')
    stop()
    const first = h.photo
    mount()
    expect(h.photo).toBe(first)
    expect(q('.tile-play').style.getPropertyValue('--photo')).toContain('QUJD')
    expect(q('.tile-play').classList.contains('no-photo')).toBe(false)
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

  it('tarjeta del torneo: entre el saludo y las pestañas, al día con usuarios, presencia y partida en curso', () => {
    mount()
    expect(h.card).toHaveBeenCalledWith(q('.menu-tournament'), expect.objectContaining({ uid: 'me' }))
    expect(q('.menu-tournament').nextElementSibling!.classList.contains('menu-grid')).toBe(true)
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
