import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  users: null as null | ((list: unknown[]) => void),
  presence: null as null | ((m: Record<string, string>) => void),
  active: null as null | ((list: unknown[]) => void),
  list: vi.fn(),
  flow: vi.fn(),
  finished: vi.fn(),
  champion: null as null | ((uid: string | null) => void),
  un: { users: vi.fn(), presence: vi.fn(), active: vi.fn() },
}))
vi.mock('../../src/core/users', async () => {
  const actual = await vi.importActual<typeof import('../../src/core/users')>('../../src/core/users')
  return {
    ratingOf: actual.ratingOf,
    rankings: actual.rankings,
    watchUsers: (cb: (l: unknown[]) => void) => {
      h.users = cb
      return h.un.users
    },
  }
})
vi.mock('../../src/core/tournaments', () => ({
  listFinishedTournaments: h.finished,
  watchLatestChampion: (cb: (uid: string | null) => void) => {
    h.champion = cb
    return () => {}
  },
}))
vi.mock('../../src/core/presence', () => ({
  watchPresence: (cb: (m: Record<string, string>) => void) => {
    h.presence = cb
    return h.un.presence
  },
}))
vi.mock('../../src/core/matches', () => ({
  listMatchesOf: h.list,
  watchActiveMatches: (_uid: string, cb: (l: unknown[]) => void) => {
    h.active = cb
    return h.un.active
  },
}))
vi.mock('../../src/ui/components/outgoing-challenge', () => ({ startChallengeFlow: h.flow }))

import { resetChampion, startChampion } from '../../src/ui/champion'
import { eloSeries } from '../../src/ui/stats'
import { render } from '../../src/ui/screens/profile'

const rating = (elo: number, games: number, wins = games, draws = 0, losses = 0): Rating => ({ elo, games, wins, draws, losses })
const u = (uid: string, name: string, ratings: Record<string, Rating> = {}): UserDoc =>
  ({ uid, name, avatar: null, ratings }) as unknown as UserDoc

const people = [
  u('me', 'Mario', { chess: rating(1300, 9, 6, 1, 2), airhockey: rating(1100, 2, 1, 0, 1) }),
  u('ana', 'Ana', { chess: rating(1250, 4) }),
  u('luis', 'Luis'),
]

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
let n = 0
/** Partida aplicada ganada (delta>0) o perdida de `me` contra `rival`. */
const match = (rival: string, delta: number, extra: Record<string, unknown> = {}) => {
  n++
  const winner = delta >= 0 ? 'me' : rival
  return {
    id: `m${n}`,
    game: 'chess',
    players: ['me', rival],
    status: 'applied',
    reports: { me: { winner, reason: 'normal' }, [rival]: { winner, reason: 'normal' } },
    eloDelta: { me: delta, [rival]: -delta },
    finishedAt: ts(1_000_000 - n * 1000),
    createdAt: ts(1_000_000 - n * 1000),
    ...extra,
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('pantalla Perfil', () => {
  let root: HTMLDivElement
  let stop: () => void
  let matches: unknown[]
  const open = async (uid = 'me', list: unknown[] = people): Promise<void> => {
    stop = render(root, { uid, me: 'me' })
    h.users!(list)
    await flush()
  }
  const q = <T extends Element = HTMLElement>(sel: string): T => root.querySelector<T>(sel)!
  const all = <T extends Element = HTMLElement>(sel: string): T[] => [...root.querySelectorAll<T>(sel)]

  beforeEach(() => {
    n = 0
    h.users = h.presence = h.active = null
    h.flow.mockReset().mockReturnValue(() => {})
    Object.values(h.un).forEach((f) => f.mockReset())
    matches = [match('ana', 18), match('luis', 15), match('ana', -14)]
    h.list.mockReset().mockImplementation(() => Promise.resolve(matches))
    resetChampion()
    h.finished.mockReset().mockResolvedValue([])
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })

  describe('tarjeta', () => {
    it('«Cambiar avatar» solo sale en el cromo propio', async () => {
      await open()
      expect(q('.pf-edit').getAttribute('href')).toBe('#/avatar')
      stop()
      await open('ana')
      expect(root.querySelector('.pf-edit')).toBeNull()
    })

    it('muestra nombre, ELO global, puesto global y récord total', async () => {
      await open()
      expect(q('.pf-name').textContent).toBe('Mi cromo')
      expect(q('.pf-sticker .sticker-name').textContent).toBe('Mario')
      expect(q('.pf-elo').textContent).toBe('1300')
      expect(q('.pf-rank').textContent).toBe('1.º de 1')
      const rec = all('.pf-rec b').map((e) => e.textContent)
      expect(rec).toEqual(['7', '1', '3'])
    })

    it('sin clasificar muestra «—» en ELO y lo dice en el puesto', async () => {
      await open('luis')
      expect(q('.pf-elo').textContent).toBe('—')
      expect(q('.pf-rank').textContent).toBe('Sin clasificar todavía')
      expect(all('.pf-rec b').map((e) => e.textContent)).toEqual(['0', '0', '0'])
    })

    it('la racha solo sale con 2 victorias seguidas o más', async () => {
      await open() // más reciente primero: V, V, D → racha 2
      expect(q('.pf-streak').textContent).toContain('2')
      stop()
      matches = [match('ana', 18), match('luis', -15), match('ana', 14)]
      await open()
      expect(root.querySelector('.pf-streak')).toBeNull()
    })

    it('la racha muestra el número de victorias', async () => {
      matches = [match('ana', 18), match('luis', 15), match('ana', 12), match('ana', -3)]
      await open()
      expect(q('.pf-streak').textContent).toContain('3')
    })

    it('un usuario inexistente muestra el aviso', async () => {
      await open('nadie')
      expect(root.textContent).toContain('Jugador no encontrado')
    })
  })

  describe('campeón', () => {
    const won = (name: string, champion: string, iso: string) => ({ id: name, name, champion, status: 'finished', finishedAt: ts(Date.parse(iso)) })

    it('el perfil del campeón lista sus torneos y su cromo lleva la copa', async () => {
      h.finished.mockResolvedValue([
        won('Copa de Navidad', 'me', '2026-12-20T12:00:00Z'),
        won('Copa de Otoño', 'ana', '2026-11-02T12:00:00Z'),
        won('Copa de Verano', 'me', '2026-08-15T12:00:00Z'),
      ])
      startChampion()
      h.champion!('me')
      await open()
      expect(all('.pf-titles li').map((e) => e.textContent)).toEqual(['Campeón de: Copa de Navidad (dic 2026)', 'Campeón de: Copa de Verano (ago 2026)'])
      expect(q('.sticker-cup').hidden).toBe(false)
    })

    it('sin títulos no hay lista ni copa', async () => {
      await open()
      expect(q('.pf-titles').hidden).toBe(true)
      expect(q('.sticker-cup').hidden).toBe(true)
    })

    it('al terminar un torneo nuevo la copa y la lista se actualizan', async () => {
      startChampion()
      h.champion!('me')
      await open('ana')
      const rival = (): string => q('.pf-h2h-row .pf-h2h-name').textContent!
      expect(q('.pf-name').textContent).toBe('Ana')
      expect(q('.sticker-cup').hidden).toBe(true)
      h.finished.mockResolvedValue([won('Copa de Reyes', 'ana', '2027-01-06T12:00:00Z')])
      h.champion!('ana')
      await flush()
      expect(q('.sticker-cup').hidden).toBe(false)
      expect(q('.pf-titles').textContent).toBe('Campeón de: Copa de Reyes (ene 2027)')
      expect(rival()).toBe('Luis')
    })
  })

  describe('gráfica', () => {
    it('elige por defecto el juego con más partidas y dibuja un punto por valor de la serie', async () => {
      await open()
      expect(q<HTMLSelectElement>('.pf-select').value).toBe('chess')
      const d = q<SVGPathElement>('.pf-line').getAttribute('d')!
      const expected = eloSeries(matches as never, 'me', 'chess', 1300).length
      expect(expected).toBe(4)
      expect(d.split(/(?=[ML])/)).toHaveLength(expected)
      expect(q('.pf-line').getAttribute('pathLength')).toBe('900')
    })

    it('margen horizontal, dash normalizado con pathLength y marcador final fuera del SVG (en porcentaje)', async () => {
      await open()
      const line = q<SVGPathElement>('.pf-line')
      // sin non-scaling-stroke: rompería la normalización del dash por pathLength
      expect(line.getAttribute('vector-effect')).toBeNull()
      const xs = [...line.getAttribute('d')!.matchAll(/[ML]([\d.]+) /g)].map((m) => Number(m[1]))
      expect(Math.min(...xs)).toBeGreaterThan(0)
      expect(Math.max(...xs)).toBeLessThan(420)
      // Con preserveAspectRatio="none" un <circle> se deformaría: el marcador es un div.
      expect(root.querySelector('svg.pf-svg circle')).toBeNull()
      const end = q('.pf-end')
      expect(end.tagName).toBe('DIV')
      expect(end.style.left).toMatch(/%$/)
      expect(end.style.top).toMatch(/%$/)
      expect(parseFloat(end.style.left)).toBeCloseTo((Math.max(...xs) / 420) * 100, 1)
    })

    it('cambiar de juego repinta la gráfica', async () => {
      await open()
      const sel = q<HTMLSelectElement>('.pf-select')
      sel.value = 'airhockey'
      sel.dispatchEvent(new Event('change'))
      // Sin partidas de air hockey en el historial, la serie es solo el ELO actual.
      expect(q<SVGPathElement>('.pf-line').getAttribute('d')!.split(/(?=[ML])/)).toHaveLength(1)
    })

    it('un juego sin partidas muestra «Aún no hay partidas»', async () => {
      await open()
      const sel = q<HTMLSelectElement>('.pf-select')
      sel.value = 'racing'
      sel.dispatchEvent(new Event('change'))
      expect(root.querySelector('.pf-line')).toBeNull()
      expect(q('.pf-chart').textContent).toContain('Aún no hay partidas')
    })

    it('sin partidas en ningún juego muestra «Aún no hay partidas»', async () => {
      matches = []
      await open('luis')
      expect(root.querySelector('.pf-line')).toBeNull()
      expect(q('.pf-chart').textContent).toContain('Aún no hay partidas')
    })
  })

  describe('ELO por juego', () => {
    it('5 filas, con «—» donde no hay ELO', async () => {
      await open()
      const rows = all('.pf-bar')
      expect(rows).toHaveLength(5)
      const vals = rows.map((r) => r.querySelector('.pf-bar-val')!.textContent)
      expect(vals).toEqual(['1300', '—', '—', '—', '1100'])
      expect(rows[0].querySelector<HTMLElement>('.pf-bar-fill')!.style.getPropertyValue('--w')).toBe('75%')
    })
  })

  describe('últimas partidas', () => {
    it('máximo 10 y solo las aplicadas', async () => {
      matches = [
        ...Array.from({ length: 12 }, (_, i) => match('ana', i + 1)),
        match('ana', 5, { status: 'disputed' }),
        match('ana', 5, { status: 'active' }),
      ]
      await open()
      expect(all('.pf-match')).toHaveLength(10)
    })

    it('cada fila: V/E/D, rival, juego, motivo y delta coloreado', async () => {
      matches = [
        match('ana', 18),
        match('luis', -14, { reports: { me: { winner: 'luis', reason: 'timeout' }, luis: { winner: 'luis', reason: 'timeout' } } }),
        match('ana', 0, { reports: { me: { winner: 'draw', reason: 'normal' }, ana: { winner: 'draw', reason: 'normal' } } }),
      ]
      await open()
      const rows = all('.pf-match')
      expect(rows[0].querySelector('.pf-res')!.textContent).toBe('V')
      expect(rows[0].querySelector('.pf-vs')!.textContent).toBe('contra Ana')
      expect(rows[0].querySelector('.pf-game')!.textContent).toBe('Ajedrez')
      expect(rows[0].querySelector('.pf-delta')!.textContent).toBe('+18')
      expect(rows[0].classList.contains('is-win')).toBe(true)
      expect(rows[1].querySelector('.pf-res')!.textContent).toBe('D')
      expect(rows[1].querySelector('.pf-how')!.textContent).toBe('por tiempo')
      expect(rows[1].querySelector('.pf-delta')!.textContent).toBe('−14')
      expect(rows[1].classList.contains('is-loss')).toBe(true)
      expect(rows[2].querySelector('.pf-res')!.textContent).toBe('E')
      expect(rows[2].classList.contains('is-draw')).toBe(true)
    })

    it('una partida resuelta por el admin lo dice y usa la resolución', async () => {
      matches = [match('ana', 9, { resolution: 'ana', reports: {} })]
      await open()
      const row = q('.pf-match')
      expect(row.querySelector('.pf-res')!.textContent).toBe('D')
      expect(row.querySelector('.pf-how')!.textContent).toBe('Resuelta por el admin')
    })

    it('mi perfil: botón Analizar partida solo en ajedrez terminado', async () => {
      matches = [
        match('ana', 10, { id: 'mx' }),
        match('luis', 5, { game: 'airhockey' }),
      ]
      await open()
      const rows = all('.pf-match')
      const link = rows[0].querySelector<HTMLAnchorElement>('.pf-analyze')!
      expect(link.textContent).toBe('Analizar partida')
      expect(link.getAttribute('href')).toBe('#/analisis/mx')
      expect(rows[1].querySelector('.pf-analyze')).toBeNull()
    })

    it('el perfil de otra persona no ofrece analizar', async () => {
      matches = [match('ana', 10, { players: ['luis', 'ana'] })]
      await open('luis')
      expect(all('.pf-match').length).toBeGreaterThan(0)
      expect(all('.pf-analyze')).toHaveLength(0)
    })

    it('un rival que ya no existe sale como «¿?»', async () => {
      matches = [match('fantasma', 10)]
      await open()
      expect(q('.pf-vs').textContent).toBe('contra ¿?')
    })

    it('sin partidas, o si falla la carga, no rompe', async () => {
      matches = []
      await open()
      expect(q('.pf-history').textContent).toContain('Aún no hay partidas')
      stop()
      h.list.mockImplementation(() => Promise.reject(new Error('x')))
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      await open()
      expect(q('.pf-history').textContent).toContain('No se ha podido cargar')
      expect(q('.pf-chart').textContent).toContain('No se ha podido cargar')
      err.mockRestore()
    })

    it('pide todas las partidas del jugador (para el cara a cara)', async () => {
      await open('ana')
      expect(h.list).toHaveBeenCalledWith('ana', 1000)
    })
  })

  describe('cara a cara', () => {
    const row = (name: string): HTMLElement => all('.pf-h2h-row').find((r) => r.querySelector('.pf-h2h-name')!.textContent === name)!

    it('muestra el récord contra cada rival y «Sin partidas» si no hay', async () => {
      // contra Ana: 1 victoria y 1 derrota; contra Luis: 1 victoria
      await open()
      expect(all('.pf-h2h-name').map((e) => e.textContent)).toEqual(['Ana', 'Luis'])
      expect(row('Ana').querySelector('.pf-h2h-score')!.textContent).toBe('1V 0E 1D')
      expect(row('Luis').querySelector('.pf-h2h-score')!.textContent).toBe('1V 0E 0D')
      stop()
      matches = []
      await open()
      expect(row('Ana').querySelector('.pf-h2h-score')!.textContent).toBe('Sin partidas')
    })

    it('cuenta más de 10 partidas aunque el historial solo muestre 10', async () => {
      matches = Array.from({ length: 12 }, (_, i) => match('ana', i + 1))
      await open()
      expect(all('.pf-match')).toHaveLength(10)
      expect(row('Ana').querySelector('.pf-h2h-score')!.textContent).toBe('12V 0E 0D')
    })

    it('la presencia no lo repinta', async () => {
      await open()
      const r = row('Ana')
      h.presence!({ ana: 'online' })
      expect(row('Ana')).toBe(r)
    })
  })

  describe('Retar', () => {
    const retar = (): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>('.pf-retar')

    it('jugador conectado y yo libre: botón que lanza el reto', async () => {
      await open('ana')
      h.presence!({ ana: 'online', me: 'online' })
      h.active!([])
      expect(retar()).not.toBeNull()
      expect(retar()!.disabled).toBe(false)
      retar()!.click()
      expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: people[1] })
    })

    it('desconectado o jugando: sin botón', async () => {
      await open('ana')
      h.presence!({ ana: 'offline' })
      expect(retar()).toBeNull()
      h.presence!({ ana: 'playing' })
      expect(retar()).toBeNull()
    })

    it('si yo tengo partida activa, está desactivado con explicación', async () => {
      await open('ana')
      h.presence!({ ana: 'online' })
      h.active!([{ id: 'x' }])
      expect(retar()!.disabled).toBe(true)
      expect(retar()!.title).toContain('partida en curso')
      h.active!([])
      expect(retar()!.disabled).toBe(false)
      expect(retar()!.hasAttribute('title')).toBe(false)
    })

    it('mi propio perfil no tiene Retar', async () => {
      await open('me')
      h.presence!({ me: 'online' })
      expect(retar()).toBeNull()
    })

    it('presencia y partidas activas no repintan gráfica ni barras', async () => {
      await open('ana')
      const line = q('.pf-line')
      const bars = all('.pf-bar-fill')
      const hist = all('.pf-match')
      h.presence!({ ana: 'online' })
      h.active!([{ id: 'x' }])
      h.active!([])
      h.presence!({ ana: 'playing' })
      expect(q('.pf-line')).toBe(line)
      all('.pf-bar-fill').forEach((b, i) => expect(b).toBe(bars[i]))
      all('.pf-match').forEach((m, i) => expect(m).toBe(hist[i]))
    })

    it('el botón conserva su nodo al cambiar la presencia de otros', async () => {
      await open('ana')
      h.presence!({ ana: 'online' })
      const b = retar()
      h.presence!({ ana: 'online', luis: 'online' })
      h.active!([])
      expect(retar()).toBe(b)
    })
  })

  describe('limpieza', () => {
    it('cancela las suscripciones y el reto en curso', async () => {
      await open('ana')
      h.presence!({ ana: 'online' })
      const close = vi.fn()
      h.flow.mockReturnValue(close)
      root.querySelector<HTMLButtonElement>('.pf-retar')!.click()
      stop()
      expect(h.un.users).toHaveBeenCalled()
      expect(h.un.presence).toHaveBeenCalled()
      expect(h.un.active).toHaveBeenCalled()
      expect(close).toHaveBeenCalled()
    })

    it('una respuesta de listMatchesOf posterior a la limpieza no pinta nada', async () => {
      let resolve!: (v: unknown[]) => void
      h.list.mockImplementation(() => new Promise((r) => (resolve = r)))
      stop = render(root, { uid: 'me', me: 'me' })
      h.users!(people)
      const before = root.innerHTML
      stop()
      resolve(matches)
      await flush()
      expect(root.innerHTML).toBe(before)
    })

    it('un fallo de listMatchesOf posterior a la limpieza no registra error', async () => {
      let reject!: (e: Error) => void
      h.list.mockImplementation(() => new Promise((_, r) => (reject = r)))
      const err = vi.spyOn(console, 'error').mockImplementation(() => {})
      stop = render(root, { uid: 'me', me: 'me' })
      h.users!(people)
      stop()
      reject(new Error('x'))
      await flush()
      expect(err).not.toHaveBeenCalled()
      err.mockRestore()
    })

    it('los cambios de usuarios o presencia tras la limpieza no pintan', async () => {
      await open('ana')
      stop()
      const before = root.innerHTML
      h.users!([u('ana', 'Cambiada')])
      h.presence!({ ana: 'online' })
      h.active!([{ id: 'x' }])
      expect(root.innerHTML).toBe(before)
    })
  })
})
