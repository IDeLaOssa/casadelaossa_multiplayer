import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  users: null as null | ((list: unknown[]) => void),
  matches: null as null | ((list: unknown[]) => void),
  since: 0,
  un: { users: vi.fn(), matches: vi.fn() },
}))
vi.mock('../../src/core/users', async () => {
  const actual = await vi.importActual<typeof import('../../src/core/users')>('../../src/core/users')
  return {
    rankings: actual.rankings,
    watchUsers: (cb: (l: unknown[]) => void) => {
      h.users = cb
      return h.un.users
    },
  }
})
vi.mock('../../src/core/matches', () => ({
  watchRecentMatches: (since: number, cb: (l: unknown[]) => void) => {
    h.since = since
    h.matches = cb
    return h.un.matches
  },
}))

import { render } from '../../src/ui/screens/rankings'

const rating = (elo: number, games: number): Rating => ({ elo, games, wins: games, losses: 0, draws: 0 })
const u = (uid: string, name: string, ratings: Record<string, Rating> = {}): UserDoc =>
  ({ uid, name, avatar: null, ratings }) as unknown as UserDoc

const people = [
  u('a', 'Ana', { chess: rating(1400, 12) }),
  u('b', 'Bea', { chess: rating(1350, 9) }),
  u('c', 'Cris', { chess: rating(1300, 8) }),
  u('me', 'Mario', { chess: rating(1250, 7) }),
  u('e', 'Eva', { chess: rating(1200, 6) }),
  u('z', 'Zoe'),
]

const finished = (ms: number) => ({ toMillis: () => ms })
const match = (uid: string, delta: number, id = 'm1') => ({
  id,
  game: 'chess',
  players: [uid, 'rival'],
  status: 'applied',
  reports: { [uid]: { winner: uid, reason: 'normal' }, rival: { winner: uid, reason: 'normal' } },
  eloDelta: { [uid]: delta, rival: -delta },
  finishedAt: finished(Date.now() - 1000),
})

describe('pantalla Clasificación', () => {
  let root: HTMLDivElement
  let stop: () => void
  const paint = (game?: string, list: unknown[] = people): void => {
    stop = render(root, { game, uid: 'me' })
    h.users!(list)
  }
  beforeEach(() => {
    h.users = h.matches = null
    Object.values(h.un).forEach((f) => f.mockReset())
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })

  it('tiene 6 pestañas con Global la primera y la activa marcada', () => {
    paint('chess')
    const tabs = [...root.querySelectorAll<HTMLAnchorElement>('.tab')]
    expect(tabs).toHaveLength(6)
    expect(tabs[0].textContent).toBe('Global')
    expect(tabs[0].getAttribute('href')).toBe('#/rankings')
    expect(tabs[1].getAttribute('href')).toBe('#/rankings/chess')
    expect(root.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(tabs[1].getAttribute('aria-current')).toBe('page')
  })

  it('un juego inválido se trata como global', () => {
    paint('nope')
    expect(root.querySelector('.tab')!.getAttribute('aria-current')).toBe('page')
    expect(h.matches).toBeNull()
  })

  it('el podio muestra el top 3 en orden 2.º, 1.º, 3.º con brillo en el 1.º y su puesto', () => {
    paint('chess')
    const cols = [...root.querySelectorAll('.pod')]
    expect(cols.map((c) => c.querySelector('.pod-name')!.textContent)).toEqual(['Bea', 'Ana', 'Cris'])
    expect(cols.map((c) => c.querySelector('.pod-elo')!.textContent)).toEqual(['1350', '1400', '1300'])
    expect(cols.map((c) => c.querySelector('.pod-bar')!.textContent)).toEqual(['2', '1', '3'])
    expect(cols.map((c) => c.classList.contains('is-foil'))).toEqual([false, true, false])
  })

  it('con 2 clasificados el podio tiene 2 columnas', () => {
    paint('chess', [people[0], people[1], people[5]])
    expect(root.querySelectorAll('.pod')).toHaveLength(2)
    expect(root.querySelectorAll('.rank-table tbody tr')).toHaveLength(0)
  })

  it('sin clasificados muestra el mensaje vacío', () => {
    paint('chess', [people[5]])
    expect(root.textContent).toContain('Todavía nadie ha jugado a Ajedrez')
    expect(root.querySelectorAll('.pod')).toHaveLength(0)
  })

  it('sin clasificados en global muestra su mensaje', () => {
    paint(undefined, [])
    expect(root.textContent).toContain('Todavía no hay nadie en la clasificación global')
  })

  it('la tabla empieza en el 4.º, marca mi fila y deja fuera a los sin clasificar', () => {
    paint('chess')
    const rows = [...root.querySelectorAll<HTMLElement>('.rank-table tbody tr')]
    expect(rows).toHaveLength(2)
    expect(rows[0].classList.contains('is-me')).toBe(true)
    expect(rows[0].querySelector('.pos')!.textContent).toBe('4')
    expect(rows[0].textContent).toContain('Mario')
    expect(rows[0].textContent).toContain('1250')
    expect(rows[0].querySelector('.games')!.textContent).toBe('7')
    expect(rows[1].classList.contains('is-me')).toBe(false)
    expect(root.textContent).not.toContain('Zoe')
  })

  it('el podio y las filas enlazan al perfil', () => {
    paint('chess')
    expect(root.querySelector('.pod.pos-1')!.getAttribute('href')).toBe('#/profile/a')
    expect(root.querySelector('.rank-table tbody a')!.getAttribute('href')).toBe('#/profile/me')
  })

  it('la tendencia de 7 días: subida, bajada y sin datos', () => {
    const before = Date.now()
    paint('chess')
    expect(h.since).toBeGreaterThanOrEqual(before - 7 * 86400_000 - 1000)
    expect(h.since).toBeLessThanOrEqual(Date.now() - 7 * 86400_000 + 1000)
    h.matches!([match('me', 12), match('e', -6, 'm2')])
    const cells = [...root.querySelectorAll<HTMLElement>('.rank-table .trend')]
    expect(cells[0].textContent).toBe('▲ 12')
    expect(cells[0].classList.contains('up')).toBe(true)
    expect(cells[1].textContent).toBe('▼ 6')
    expect(cells[1].classList.contains('down')).toBe(true)
    h.matches!([])
    expect([...root.querySelectorAll('.rank-table .trend')].map((c) => c.textContent)).toEqual(['—', '—'])
  })

  it('en global no hay columna de tendencia ni se piden partidas', () => {
    paint(undefined)
    expect(h.matches).toBeNull()
    expect(root.querySelector('.trend')).toBeNull()
    expect(root.querySelectorAll('.rank-table th')).toHaveLength(4)
    expect(root.querySelectorAll('.pod')).toHaveLength(3)
  })

  it('las actualizaciones de datos no reinician las animaciones del podio', () => {
    paint('chess')
    expect(root.querySelectorAll('.pod.is-anim')).toHaveLength(3)
    expect(root.querySelectorAll('.rank-table tbody tr.is-anim')).toHaveLength(2)
    h.users!([...people])
    expect(root.querySelectorAll('.pod')).toHaveLength(3)
    expect(root.querySelectorAll('.is-anim')).toHaveLength(0)
    h.matches!([match('me', 3)])
    expect(root.querySelectorAll('.is-anim')).toHaveLength(0)
  })

  it('llegar partidas no recrea los nodos del podio ni de la tabla y actualiza la tendencia en sitio', () => {
    paint('chess')
    const pods = [...root.querySelectorAll('.pod')]
    const rows = [...root.querySelectorAll('.rank-table tbody tr')]
    const cells = [...root.querySelectorAll('.rank-table .trend')]
    h.matches!([match('me', 12)])
    expect([...root.querySelectorAll('.pod')].every((el, i) => el === pods[i])).toBe(true)
    expect([...root.querySelectorAll('.rank-table tbody tr')].every((el, i) => el === rows[i])).toBe(true)
    expect([...root.querySelectorAll('.rank-table .trend')].every((el, i) => el === cells[i])).toBe(true)
    expect(cells[0].textContent).toBe('▲ 12')
    expect(root.querySelectorAll('.is-anim')).toHaveLength(5)
  })

  it('con 3 o menos clasificados la tabla se oculta', () => {
    paint('chess', people.slice(0, 3))
    expect((root.querySelector('.rk-table') as HTMLElement).hidden).toBe(true)
  })

  it('al limpiar se cancelan las suscripciones', () => {
    paint('chess')
    stop()
    expect(h.un.users).toHaveBeenCalled()
    expect(h.un.matches).toHaveBeenCalled()
  })
})
