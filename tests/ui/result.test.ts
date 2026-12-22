import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchDoc, Rating, UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  match: null as null | ((m: unknown) => void),
  users: null as null | ((l: unknown[]) => void),
  un: { match: vi.fn(), users: vi.fn() },
  list: vi.fn(),
  flow: vi.fn(),
  closeFlow: vi.fn(),
  confetti: vi.fn(),
  cancelConfetti: vi.fn(),
  streak: vi.fn(),
  advance: vi.fn(async (_t: string, _s: string) => {}),
}))
vi.mock('../../src/core/matches', () => ({
  watchMatch: (_id: string, cb: (m: unknown) => void) => {
    h.match = cb
    return h.un.match
  },
  listMatchesOf: h.list,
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
vi.mock('../../src/core/tournaments', () => ({ advanceByRace: h.advance }))
vi.mock('../../src/ui/components/outgoing-challenge', () => ({ startChallengeFlow: h.flow }))
vi.mock('../../src/ui/components/confetti', () => ({ launchConfetti: h.confetti }))
vi.mock('../../src/ui/stats', () => ({ currentStreak: h.streak }))

import { render } from '../../src/ui/screens/result'

const rating = (elo: number): Rating => ({ elo, games: 5, wins: 3, draws: 1, losses: 1 })
const user = (uid: string, name: string, elo: number, lastMatchId: string | null = 'm1'): UserDoc =>
  ({ uid, name, avatar: null, photoURL: null, lastMatchId, ratings: { chess: rating(elo) } }) as unknown as UserDoc

const applied = (winner: string, extra: Partial<MatchDoc> = {}): MatchDoc =>
  ({
    game: 'chess',
    status: 'applied',
    players: ['me', 'ana'],
    reports: { me: { winner, reason: 'checkmate' }, ana: { winner, reason: 'checkmate' } },
    eloDelta: winner === 'me' ? { me: 18, ana: -18 } : winner === 'ana' ? { me: -14, ana: 14 } : { me: 0, ana: 0 },
    ...extra,
  }) as unknown as MatchDoc

const text = (c: HTMLElement): string => c.textContent ?? ''

describe('pantalla de resultado', () => {
  let c: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    Object.values(h.un).forEach((f) => f.mockReset())
    h.confetti.mockReset().mockReturnValue(h.cancelConfetti)
    h.cancelConfetti.mockReset()
    h.flow.mockReset().mockReturnValue(h.closeFlow)
    h.closeFlow.mockReset()
    h.list.mockReset().mockResolvedValue([])
    h.streak.mockReset().mockReturnValue(0)
    c = document.createElement('div')
    document.body.replaceChildren(c)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  const mount = (m: MatchDoc | null, me = 1218) => {
    const cleanup = render(c, { id: 'm1', uid: 'me' })
    h.users!([user('me', 'Mario', me), user('ana', 'Ana', 1300)])
    if (m) h.match!(m)
    return cleanup
  }
  const eloNum = (): HTMLElement => c.querySelector('.is-me .result-elo-num') as HTMLElement

  it('victoria: cartel, .is-win, confeti con el color del juego, contador y +18', async () => {
    mount(applied('me'))
    expect(text(c)).toContain('¡Has ganado!')
    expect(c.querySelector('.result-card')!.classList.contains('is-win')).toBe(true)
    expect(h.confetti).toHaveBeenCalledTimes(1)
    const [host, colors] = h.confetti.mock.calls[0]
    expect(host).toBeInstanceOf(HTMLElement)
    expect(colors).toContain('#7a9a7e')
    expect(eloNum().textContent).toBe('1200')
    vi.advanceTimersByTime(300)
    const mid = Number(eloNum().textContent)
    expect(mid).toBeGreaterThan(1200)
    expect(mid).toBeLessThan(1218)
    vi.advanceTimersByTime(2000)
    expect(eloNum().textContent).toBe('1218')
    const delta = c.querySelector('.is-me .result-delta')!
    expect(delta.textContent).toBe('+18')
    expect(delta.classList.contains('is-up')).toBe(true)
  })

  it('carrera del torneo terminada: avanza el cruce una vez y muestra «Ver cuadro»', () => {
    h.advance.mockClear()
    const opts = { circuit: 'monaco', tournament: 't1', slot: 'r0-0' }
    mount(applied('me', { game: 'racing', options: opts }))
    h.match!(applied('me', { game: 'racing', options: opts }))
    expect(h.advance).toHaveBeenCalledTimes(1)
    expect(h.advance).toHaveBeenCalledWith('t1', 'r0-0')
    const link = [...c.querySelectorAll('a')].find((a) => a.textContent === 'Ver cuadro')!
    expect(link.hidden).toBe(false)
    expect(link.getAttribute('href')).toBe('#/torneo/t1')
  })

  it('si avanzar el cruce falla, la pantalla sigue entera', async () => {
    h.advance.mockReset().mockRejectedValue(new Error('red'))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mount(applied('me', { game: 'racing', options: { circuit: 'monaco', tournament: 't1', slot: 'r0-0' } }))
    await vi.waitFor(() => expect(err).toHaveBeenCalled())
    expect(text(c)).toContain('¡Has ganado!')
    err.mockRestore()
  })

  it('carrera del torneo aún en juego o partida normal: ni avance ni «Ver cuadro»', () => {
    h.advance.mockClear()
    mount(applied('me', { game: 'racing', status: 'active', reports: {}, options: { circuit: 'monaco', tournament: 't1', slot: 'r0-0' } }))
    mount(applied('me', { game: 'racing', options: { circuit: 'monaco' } }))
    expect(h.advance).not.toHaveBeenCalled()
    expect([...c.querySelectorAll('a')].find((a) => a.textContent === 'Ver cuadro')?.hidden ?? true).toBe(true)
  })

  it('revancha de una carrera del torneo ya decidida: carrera normal en el mismo circuito', () => {
    mount(applied('me', { game: 'racing', options: { circuit: 'monaco', tournament: 't1', slot: 'r0-0' } }))
    c.querySelector<HTMLButtonElement>('.btn-primary')!.click()
    expect(h.flow).toHaveBeenCalledWith(expect.objectContaining({ options: { circuit: 'monaco' } }))
  })

  it('revancha tras un empate en el torneo: vuelve a ser la carrera del cruce', () => {
    const opts = { circuit: 'monaco', tournament: 't1', slot: 'r0-0' }
    mount(applied('draw', { game: 'racing', options: opts }))
    c.querySelector<HTMLButtonElement>('.btn-primary')!.click()
    expect(h.flow).toHaveBeenCalledWith(expect.objectContaining({ options: opts }))
  })

  it('torneo con la carrera aún sin cerrar: sin «Revancha»; si acaba en empate, es la carrera del cruce', () => {
    const opts = { circuit: 'monaco', tournament: 't1', slot: 'r0-0' }
    const mine = { me: { winner: 'me', reason: 'normal' as const } }
    mount(applied('me', { game: 'racing', status: 'active', reports: mine, options: opts }))
    const rematch = c.querySelector<HTMLButtonElement>('.btn-primary')!
    expect(rematch.hidden).toBe(true)
    h.match!(applied('draw', { game: 'racing', options: opts }))
    expect(rematch.hidden).toBe(false)
    rematch.click()
    expect(h.flow).toHaveBeenCalledWith(expect.objectContaining({ options: opts }))
  })

  it('torneo en disputa: el cruce no está decidido, sin «Revancha»; anulada, vuelve a ser del cruce', () => {
    const opts = { circuit: 'monaco', tournament: 't1', slot: 'r0-0' }
    mount(applied('me', { game: 'racing', status: 'disputed', options: opts }))
    const rematch = c.querySelector<HTMLButtonElement>('.btn-primary')!
    expect(rematch.hidden).toBe(true)
    h.match!(applied('me', { game: 'racing', status: 'annulled', options: opts }))
    expect(rematch.hidden).toBe(false)
    rematch.click()
    expect(h.flow).toHaveBeenCalledWith(expect.objectContaining({ options: opts }))
  })

  it('carrera normal con mi reporte y sin el del rival: «Revancha» a la vista', () => {
    mount(applied('me', { game: 'racing', status: 'active', reports: { me: { winner: 'me', reason: 'normal' } }, options: { circuit: 'monaco' } }))
    expect(c.querySelector<HTMLButtonElement>('.btn-primary')!.hidden).toBe(false)
  })

  it('botón Analizar partida: solo en ajedrez no activo en el que juego', () => {
    mount(applied('me'))
    const link = c.querySelector<HTMLAnchorElement>('.result-analyze')!
    expect(link.hidden).toBe(false)
    expect(link.textContent).toBe('🔍 Analizar partida')
    expect(link.getAttribute('href')).toBe('#/analisis/m1')
    mount(applied('me', { game: 'airhockey' }))
    expect(c.querySelector<HTMLAnchorElement>('.result-analyze')!.hidden).toBe(true)
    mount(applied('me', { status: 'active', reports: {} }))
    expect(c.querySelector<HTMLAnchorElement>('.result-analyze')!.hidden).toBe(true)
    mount(applied('me', { players: ['x', 'y'] as never }))
    expect(c.querySelector<HTMLAnchorElement>('.result-analyze')!.hidden).toBe(true)
  })

  it('derrota: HAS PERDIDO, .is-loss con shake, sin confeti y −14', () => {
    mount(applied('ana'), 1186)
    const card = c.querySelector('.result-card')!
    expect(text(c)).toContain('Has perdido')
    expect(card.classList.contains('is-loss')).toBe(true)
    expect(card.classList.contains('shake')).toBe(true)
    expect(h.confetti).not.toHaveBeenCalled()
    expect(c.querySelector('.is-me .result-delta')!.textContent).toBe('−14')
    expect(eloNum().textContent).toBe('1200')
    vi.advanceTimersByTime(3000)
    expect(eloNum().textContent).toBe('1186')
  })

  it('derrota con movimiento reducido: sin sacudida', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    mount(applied('ana'), 1186)
    expect(c.querySelector('.result-card')!.classList.contains('shake')).toBe(false)
    expect(eloNum().textContent).toBe('1186')
  })

  it('tablas: cartel neutro y sin confeti', () => {
    mount(applied('draw'), 1200)
    expect(text(c)).toContain('Tablas')
    expect(c.querySelector('.result-card')!.classList.contains('is-draw')).toBe(true)
    expect(h.confetti).not.toHaveBeenCalled()
  })

  it('racha de 2 o más al ganar → «Racha de N»; sin racha no hay insignia', async () => {
    h.streak.mockReturnValue(3)
    mount(applied('me'))
    await vi.advanceTimersByTimeAsync(0)
    expect(text(c)).toContain('Racha de 3')
  })

  it('racha de 1 → sin insignia', async () => {
    h.streak.mockReturnValue(1)
    mount(applied('me'))
    await vi.advanceTimersByTimeAsync(0)
    expect(text(c)).not.toContain('Racha')
  })

  it.each([
    ['disputed', 'Resultado en disputa, lo revisará el administrador.'],
    ['annulled', 'No cuenta para el ranking.'],
    ['finished', 'Aplicando el ELO…'],
  ])('estado %s conserva su texto y no celebra', (status, msg) => {
    mount({ ...applied('me'), status } as unknown as MatchDoc)
    expect(text(c)).toContain(msg)
    expect(h.confetti).not.toHaveBeenCalled()
    expect(c.querySelector('.result-card')!.className).not.toMatch(/is-(win|loss|draw)/)
    expect(c.querySelector('.confetti')).toBeNull()
  })

  it('botones: Revancha lanza el reto y «Ver clasificación» enlaza al ranking del juego', () => {
    mount(applied('me'))
    const rematch = [...c.querySelectorAll('button')].find((b) => b.textContent === 'Revancha')!
    rematch.click()
    expect(h.flow).toHaveBeenCalledWith({ me: 'me', opponent: { uid: 'ana', name: 'Ana' }, game: 'chess', options: undefined, rematch: true })
    const a = [...c.querySelectorAll('a')].find((x) => x.textContent === 'Ver clasificación')!
    expect(a.getAttribute('href')).toBe('#/rankings/chess')
    expect([...c.querySelectorAll('a')].some((x) => x.textContent === 'Volver')).toBe(false)
  })

  it('salir a mitad del contador o del confeti lo cancela todo', () => {
    const cleanup = mount(applied('me'))
    vi.advanceTimersByTime(200)
    cleanup()
    expect(h.cancelConfetti).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    const frozen = eloNum().textContent
    vi.advanceTimersByTime(3000)
    expect(eloNum().textContent).toBe(frozen)
    expect(h.un.match).toHaveBeenCalled()
    expect(h.un.users).toHaveBeenCalled()
  })

  it('una racha que llega tras salir no pinta nada', async () => {
    h.streak.mockReturnValue(5)
    const cleanup = mount(applied('me'))
    cleanup()
    await vi.advanceTimersByTimeAsync(0)
    expect(text(c)).not.toContain('Racha')
  })

  it('la celebración sale una sola vez aunque lleguen más snapshots', () => {
    mount(applied('me'))
    vi.advanceTimersByTime(300)
    const before = eloNum().textContent
    h.match!(applied('me'))
    h.users!([user('me', 'Mario', 1218), user('ana', 'Ana', 1301)])
    h.match!(applied('me'))
    expect(h.confetti).toHaveBeenCalledTimes(1)
    expect(eloNum().textContent).toBe(before)
    vi.advanceTimersByTime(2000)
    expect(eloNum().textContent).toBe('1218')
    expect(h.list).toHaveBeenCalledTimes(1)
  })

  it('si los usuarios llegan después del snapshot, el contador arranca entonces, una vez', () => {
    render(c, { id: 'm1', uid: 'me' })
    h.match!(applied('me'))
    expect(h.confetti).toHaveBeenCalledTimes(1)
    h.users!([user('me', 'Mario', 1218), user('ana', 'Ana', 1300)])
    expect(eloNum().textContent).toBe('1200')
    vi.advanceTimersByTime(2000)
    expect(eloNum().textContent).toBe('1218')
    h.users!([user('me', 'Mario', 1218)])
    expect(h.confetti).toHaveBeenCalledTimes(1)
  })

  it('con el rating viejo y sin lastMatchId no arranca el contador; al llegar el usuario actualizado acaba en el ELO nuevo', () => {
    render(c, { id: 'm1', uid: 'me' })
    h.users!([user('me', 'Mario', 1200, null), user('ana', 'Ana', 1300, null)])
    h.match!(applied('me'))
    vi.advanceTimersByTime(3000)
    expect(c.querySelector('.is-me .result-elo')!.hasAttribute('hidden')).toBe(true)
    h.users!([user('me', 'Mario', 1218), user('ana', 'Ana', 1282)])
    vi.advanceTimersByTime(3000)
    expect(eloNum().textContent).toBe('1218')
  })

  it('con estadísticas guardadas pinta la tabla Tú / Rival', () => {
    sessionStorage.setItem('match-stats:m1', JSON.stringify({ rows: [{ label: 'Goles', me: '3', opp: '1' }, { label: 'Tiros', me: '5', opp: '4' }] }))
    mount(applied('me'))
    const t = c.querySelector('.result-stats') as HTMLElement
    expect(t).not.toBeNull()
    expect(t.textContent).toContain('Tú')
    expect(t.textContent).toContain('Rival')
    expect(t.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(t.textContent).toContain('Goles')
    sessionStorage.clear()
  })

  it('sin estadísticas no hay tabla', () => {
    sessionStorage.clear()
    mount(applied('me'))
    expect(c.querySelector('.result-stats')).toBeNull()
  })
})
