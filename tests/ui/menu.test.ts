import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Timestamp } from 'firebase/firestore'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  // El menú y su rótulo escuchan los usuarios por separado.
  usersCbs: [] as Array<(list: unknown[]) => void>,
  usersErrors: [] as Array<() => void>,
  presenceError: null as null | (() => void),
  presence: null as null | ((m: Record<string, string>) => void),
  active: null as null | ((list: unknown[]) => void),
  group: null as null | ((list: unknown[]) => void),
  // El menú y su rótulo piden los resultados de la semana por separado.
  recentCbs: [] as Array<(list: unknown[]) => void>,
  photo: null as null | ((d: string | null) => void),
  matchesOf: vi.fn(),
  flow: vi.fn(),
  card: vi.fn(),
  cardHandle: { update: vi.fn(), destroy: vi.fn() },
  un: {
    users: vi.fn(),
    presence: vi.fn(),
    active: vi.fn(),
    group: vi.fn(),
    photo: vi.fn(),
    recent: vi.fn(),
  },
}))
vi.mock('../../src/core/users', async () => {
  const actual = await vi.importActual<typeof import('../../src/core/users')>('../../src/core/users')
  return {
    rankings: actual.rankings,
    watchUsers: (cb: (l: unknown[]) => void, _fb?: unknown, onError?: () => void) => {
      h.usersCbs.push(cb)
      if (onError) h.usersErrors.push(onError)
      return h.un.users
    },
  }
})
vi.mock('../../src/core/presence', () => ({
  watchPresence: (cb: (m: Record<string, string>) => void, _fb?: unknown, onError?: () => void) => {
    h.presence = cb
    h.presenceError = onError ?? null
    return h.un.presence
  },
}))
vi.mock('../../src/core/matches', () => ({
  watchActiveMatches: (_uid: string, cb: (l: unknown[]) => void) => {
    h.active = cb
    return h.un.active
  },
  watchGroupActiveMatches: (cb: (l: unknown[]) => void) => {
    h.group = cb
    return h.un.group
  },
  listMatchesOf: h.matchesOf,
  watchRecentMatches: (_since: number, cb: (l: unknown[]) => void) => {
    h.recentCbs.push(cb)
    return h.un.recent
  },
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
import { clearH2hCache } from '../../src/ui/components/h2h-line'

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
const emitRecent = (list: unknown[]): void => h.recentCbs.forEach((cb) => cb(list))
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
    clearH2hCache()
    h.usersCbs.length = 0
    h.usersErrors.length = 0
    h.recentCbs.length = 0
    h.presence = h.active = h.group = h.photo = null
    h.matchesOf.mockReset().mockResolvedValue([])
    h.card.mockReset().mockReturnValue(h.cardHandle)
    h.cardHandle.update.mockReset()
    h.cardHandle.destroy.mockReset()
    h.flow.mockReset().mockReturnValue(() => {})
    Object.values(h.un).forEach((f) => f.mockReset())
    root = document.createElement('div')
    document.body.replaceChildren(root)
    // Estrecho (< 901 px): la página de cromos. El campo se prueba aparte.
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  })
  afterEach(() => {
    stop?.()
    vi.unstubAllGlobals()
  })

  const mount = (): void => {
    stop = render(root, { uid: 'me' })
    emitUsers(people)
    h.presence!(presence)
  }
  const q = <T extends Element = HTMLElement>(sel: string): T => root.querySelector<T>(sel) as T

  const cells = () => [...root.querySelectorAll('.album-cell')]
  const cellOf = (name: string) => cells().find((c) => c.querySelector('.sticker-name')!.textContent === name)!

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

  const openOf = (name: string) => cellOf(name).querySelector<HTMLButtonElement>('button')!.click()
  const card = () => document.querySelector<HTMLElement>('.person-card')
  const inCard = <T extends Element = HTMLElement>(sel: string) => card()!.querySelector<T>(sel) as T

  it('tocar un cromo abre la ficha; desde ella se reta sin fijar el juego', () => {
    mount()
    openOf('Zoe')
    expect(card()!.classList.contains('is-sheet')).toBe(true)
    expect(inCard('.pc-name').textContent).toBe('Zoe')
    inCard<HTMLButtonElement>('.pc-retar').click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: people[5] })
    expect(h.flow.mock.calls[0][0]).not.toHaveProperty('game')
    expect(card()).toBeNull()
  })

  it('jugando lleva la banda; quien no está, su personaje apagado y «No está»; sin avatar, silueta', () => {
    emitUsers([])
    mount()
    expect(cellOf('Luis').querySelector('.sticker-band')!.textContent).toBe('Jugando')
    expect(cellOf('Marta').querySelector('.is-offline .sticker-pic canvas')).not.toBeNull()
    expect(cellOf('Marta').textContent).toContain('No está')
    emitUsers([u('me', 'Mario'), { ...u('n', 'Nadia'), avatar: null }])
    expect(cellOf('Nadia').querySelector('.silhouette')!.textContent).toBe('?')
    openOf('Nadia')
    expect(inCard('.pc-why').textContent).toContain('No está')
    expect(card()!.querySelector('.pc-retar')).toBeNull()
    expect(inCard<HTMLAnchorElement>('.pc-profile').getAttribute('href')).toBe('#/profile/n')
  })

  it('con una partida mía en curso no se puede retar y se explica a la vista', () => {
    mount()
    expect(q('.album-hint').textContent).toBe('Toca un cromo para retar')
    openOf('Ana')
    h.active!([{ id: 'm1' }])
    expect(inCard<HTMLButtonElement>('.pc-retar').disabled).toBe(true)
    expect(inCard('.pc-why').textContent).toContain('Termina tu partida')
    expect(q('.album-hint').textContent).toBe('Termina tu partida para poder retar')
    h.active!([])
    expect(inCard<HTMLButtonElement>('.pc-retar').disabled).toBe(false)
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

  it('mi cromo: enlace a mi perfil y ELO global', () => {
    mount()
    expect(q('.sticker-me').getAttribute('href')).toBe('#/profile/me')
    expect(q('.sticker-me').classList.contains('person-me')).toBe(true)
    expect(q('.sticker-me .sticker-elo').textContent).toBe('1300')
  })

  it('mi cromo: sin ELO global muestra «—»', () => {
    stop = render(root, { uid: 'me' })
    emitUsers([u('me', 'Mario')])
    h.presence!({ me: 'online' })
    expect(q('.sticker-me .sticker-elo').textContent).toBe('—')
  })

  it('brazalete, copa y racha (3 o más en la semana) en el cromo, con texto para lector', () => {
    mount()
    expect(cellOf('Ana').querySelector('.badge-captain')!.textContent).toContain('capitán')
    emitRecent([won(1), won(2)])
    expect(root.querySelector('.badge-streak')).toBeNull()
    emitRecent([won(1), won(2), won(3)])
    expect(cellOf('Mario').querySelector('.badge-streak')!.textContent).toContain('3')
    expect(cellOf('Mario').querySelector('.badge-streak .sr-only')!.textContent).toContain('racha')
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

  describe('en ordenador: el equipo en el campo', () => {
    let wide = true
    const listeners = new Set<() => void>()
    beforeEach(() => {
      wide = true
      listeners.clear()
      vi.stubGlobal('matchMedia', (query: string) => ({
        get matches() {
          return query.includes('901') && wide
        },
        addEventListener: (_: string, f: () => void) => listeners.add(f),
        removeEventListener: (_: string, f: () => void) => listeners.delete(f),
      }))
    })
    const person = (uid: string) => q<HTMLElement>(`.squad .person[data-uid="${uid}"]`)
    const tag = (uid: string) => person(uid).querySelector('.fp-tag')!.textContent

    it('monta el campo y no la página de cromos, y cambia en vivo al estrechar', () => {
      mount()
      expect(root.querySelector('.squad')).not.toBeNull()
      expect(root.querySelector('.album-page')).toBeNull()
      expect(root.querySelector('.ticker')).toBeNull()
      expect(root.querySelectorAll('.squad .person')).toHaveLength(6)
      wide = false
      listeners.forEach((f) => f())
      expect(root.querySelector('.squad')).toBeNull()
      expect(root.querySelectorAll('.album-cell')).toHaveLength(6)
    })

    it('cada persona con su placa, y el cartel dice quién está libre', () => {
      mount()
      expect(person('me').getAttribute('href')).toBe('#/profile/me')
      expect(tag('me')).toBe('1300')
      expect(tag('ana')).toBe('Retar')
      expect(tag('marta')).toBe('No está')
      expect(tag('luis')).toBe('Jugando')
      expect(q('.squad-banner').textContent).toBe('Ana y Zoe están libres. Toca para retar')
      expect(q('.squad-count').getAttribute('href')).toBe('#/amigos')
      expect(q('.squad-count').textContent).toBe('4 de 6 aquí')
    })

    it('sin nadie más, el cartel manda a entrenar', () => {
      stop = render(root, { uid: 'me' })
      emitUsers(people)
      h.presence!({ me: 'online' })
      expect(q('.squad-banner a').getAttribute('href')).toBe('#/juegos')
    })

    it('cada persona conserva su nodo (y el foco) entre repintados', () => {
      mount()
      const zoe = person('zoe')
      zoe.focus()
      h.presence!({ ...presence, zoe: 'offline' })
      expect(person('zoe')).toBe(zoe)
      expect(document.activeElement).toBe(zoe)
      expect(zoe.classList.contains('is-away')).toBe(true)
    })

    it('al cargar nada se mueve; quien llega corre al frente', () => {
      mount()
      expect(q('.squad').classList.contains('is-moving')).toBe(false)
      h.presence!({ ...presence, marta: 'online' })
      expect(q('.squad').classList.contains('is-moving')).toBe(true)
      expect(person('marta').classList.contains('is-arriving')).toBe(true)
      expect(person('ana').classList.contains('is-arriving')).toBe(false)
    })

    it('la pareja que juega lleva el icono de su juego', () => {
      mount()
      h.presence!({ ...presence, bea: 'playing' })
      h.group!([{ id: 'g', game: 'racing', players: ['luis', 'bea'], status: 'active', reports: {}, createdAt: ts(Date.now()) }])
      expect(root.querySelector('.squad-pair svg.game-icon')).not.toBeNull()
      expect(q('.squad-pair').textContent).toContain('Jugando')
      expect(q('.squad-pair').textContent).toContain('Carreras')
    })

    it('ficha: historial, mejor juego y retar; se cierra con Escape y devuelve el foco', async () => {
      h.matchesOf.mockResolvedValue([won(1), won(2)])
      mount()
      person('ana').click()
      const card = document.querySelector<HTMLElement>('.person-card')!
      expect(card.getAttribute('role')).toBe('dialog')
      expect(card.classList.contains('is-sheet')).toBe(false)
      expect(card.contains(document.activeElement)).toBe(true)
      await flush()
      expect(card.querySelector('.pc-duel')!.textContent).toBe('Le ganas 2 a 0')
      expect(card.querySelector('.pc-best')!.textContent).toContain('Ajedrez')
      expect(card.querySelector('.pc-elo')!.textContent).toContain('1400')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      expect(document.querySelector('.person-card')).toBeNull()
      expect(document.activeElement).toBe(person('ana'))
    })

    it('ficha: se cierra tocando fuera; quien juega dice por qué no se le reta', () => {
      mount()
      person('luis').click()
      expect(document.querySelector('.pc-why')!.textContent).toContain('jugando')
      expect(document.querySelector('.pc-retar')).toBeNull()
      document.body.click()
      expect(document.querySelector('.person-card')).toBeNull()
    })

    const banner = () => q('.squad-banner')

    it('el cartel no se reescribe si dice lo mismo', () => {
      mount()
      const said = banner().firstChild
      h.presence!({ ...presence, marta: 'offline' })
      expect(banner().firstChild).toBe(said)
      h.presence!({ ...presence, zoe: 'offline' })
      expect(banner().firstChild).not.toBe(said)
    })

    it('mientras carga lo dice; a los 10 s pide recargar y se recupera solo si llegan los datos', () => {
      vi.useFakeTimers()
      try {
        stop = render(root, { uid: 'me' })
        expect(banner().textContent).toBe('Abriendo el campo…')
        vi.advanceTimersByTime(9_000)
        expect(banner().textContent).toBe('Abriendo el campo…')
        vi.advanceTimersByTime(1_500)
        expect(banner().textContent).toBe('No se ha podido cargar el grupo. Recarga la página')
        emitUsers(people)
        h.presence!(presence)
        expect(banner().textContent).toBe('Ana y Zoe están libres. Toca para retar')
      } finally {
        stop()
        vi.useRealTimers()
      }
    })

    it('si una escucha falla antes de cargar, lo dice sin esperar', () => {
      stop = render(root, { uid: 'me' })
      h.presenceError!()
      expect(banner().textContent).toBe('No se ha podido cargar el grupo. Recarga la página')
      stop()
      stop = render(root, { uid: 'me' })
      h.usersErrors.at(-1)!()
      expect(banner().textContent).toBe('No se ha podido cargar el grupo. Recarga la página')
    })

    /** Las personas en el orden en que se ven: ausentes, frente (de atrás a delante) y quien juega. */
    const domOrder = () => [...root.querySelectorAll<HTMLElement>('.squad .person')].map((e) => e.dataset.uid)
    const seen = () => {
      const rank = (e: HTMLElement) => (e.classList.contains('is-away') ? 0 : e.classList.contains('is-playing') ? 2 : 1)
      const at = (e: HTMLElement) => /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(e.style.transform)!.slice(1).map(Number)
      const row = (e: HTMLElement) => Math.round(at(e)[1] + parseFloat(e.style.height) - parseFloat(e.style.getPropertyValue("--plate-h")))
      return [...root.querySelectorAll<HTMLElement>('.squad .person')]
        .sort((a, b) => rank(a) - rank(b) || row(a) - row(b) || at(a)[0] - at(b)[0])
        .map((e) => e.dataset.uid)
    }

    it('el tabulador sigue el orden en que se ven, sin perder el foco ni cortar la carrera', () => {
      vi.useFakeTimers()
      try {
        mount()
        expect(domOrder()).toEqual(seen())
        const zoe = person('zoe')
        zoe.focus()
        const before = domOrder()
        h.presence!({ ...presence, marta: 'online', zoe: 'offline' })
        // Mientras corren no se toca el DOM: se cortaría la animación.
        expect(domOrder()).toEqual(before)
        vi.advanceTimersByTime(1_000)
        expect(domOrder()).toEqual(seen())
        expect(person('zoe')).toBe(zoe)
        expect(document.activeElement).toBe(zoe)
      } finally {
        stop()
        vi.useRealTimers()
      }
    })

    it('el brazalete va sobre la figura y se sigue leyendo', () => {
      mount()
      const band = person('ana').querySelector('.fp-fig .fp-body .badge-captain')!
      expect(band.textContent).toContain('capitán')
      expect(band.closest('[aria-hidden="true"]')).toBeNull()
    })

    it('últimos partidos, clasificación y juegos', () => {
      mount()
      expect(q('.gm-recent').textContent).toContain('Nadie ha jugado')
      emitRecent([won(1)])
      expect(q('.gm-recent li').textContent).toContain('Mario ganó a Ana')
      expect([...root.querySelectorAll('.gm-rank .gm-name')].map((e) => e.textContent)).toEqual(['Ana', 'Mario', 'Luis', 'Marta'])
      expect([...root.querySelectorAll('.gm-games a')].map((a) => a.getAttribute('href'))).toEqual(
        ['chess', 'futsal', 'basketball', 'racing', 'airhockey'].map((g) => `#/juegos/${g}`),
      )
      h.photo!('data:image/jpeg;base64,QUJD')
      expect(q('.album-photo img').getAttribute('src')).toContain('QUJD')
    })

    it('la tarjeta del torneo sigue entre el campo y los juegos; la limpieza cierra la ficha', () => {
      mount()
      expect(q('.squad').compareDocumentPosition(q('.menu-tournament')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(q('.menu-tournament').compareDocumentPosition(q('.gm-games')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      person('ana').click()
      stop()
      expect(document.querySelector('.person-card')).toBeNull()
      expect(listeners.size).toBe(0)
      expect(h.un.group).toHaveBeenCalled()
      expect(h.un.recent).toHaveBeenCalled()
    })
  })

  it('la limpieza se da de baja de todo', () => {
    mount()
    stop()
    for (const [name, f] of Object.entries(h.un)) {
      // La foto va por una suscripción compartida que sobrevive al menú (no se vuelve a descargar).
      if (name === 'photo') expect(f).not.toHaveBeenCalled()
      else expect(f).toHaveBeenCalled()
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
