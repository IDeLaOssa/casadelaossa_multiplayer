import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserDoc } from '../../../src/core/types'

const h = vi.hoisted(() => ({
  open: null as null | ((t: unknown) => void),
  slots: new Map<string, (l: unknown[]) => void>(),
  entries: new Map<string, (l: unknown[]) => void>(),
  match: new Map<string, (m: unknown) => void>(),
  un: { open: vi.fn(), slots: vi.fn(), entries: vi.fn(), match: vi.fn() },
  join: vi.fn(async () => {}),
  leave: vi.fn(async () => {}),
  race: vi.fn(async () => {}),
  deadline: vi.fn(async () => {}),
  flow: vi.fn(),
  champion: null as null | ((uid: string | null) => void),
}))
vi.mock('../../../src/core/tournaments', () => ({
  watchLatestChampion: (cb: (uid: string | null) => void) => {
    h.champion = cb
    return () => {}
  },
  watchOpenTournament: (cb: (t: unknown) => void) => {
    h.open = cb
    return h.un.open
  },
  watchSlots: (tid: string, cb: (l: unknown[]) => void) => {
    h.slots.set(tid, cb)
    return h.un.slots
  },
  watchEntries: (tid: string, cb: (l: unknown[]) => void) => {
    h.entries.set(tid, cb)
    return h.un.entries
  },
  joinTournament: h.join,
  leaveTournament: h.leave,
  advanceByRace: h.race,
  advanceByDeadline: h.deadline,
  tournamentChallengeOptions: (tid: string, s: { id: string; circuit: string }) => ({ circuit: s.circuit, tournament: tid, slot: s.id }),
}))
vi.mock('../../../src/core/matches', () => ({
  watchMatch: (id: string, cb: (m: unknown) => void) => {
    h.match.set(id, cb)
    return h.un.match
  },
}))
vi.mock('../../../src/ui/components/outgoing-challenge', () => ({ startChallengeFlow: h.flow }))

import { resetChampion, startChampion } from '../../../src/ui/champion'
import { deadlineText, mountTournamentCard } from '../../../src/ui/components/tournament-card'

const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const user = (uid: string, name: string) => ({ uid, name, avatar: null, ratings: {} }) as unknown as UserDoc
const users = [user('me', 'Mario'), user('beto', 'Beto'), user('ana', 'Ana'), user('bea', 'Bea')]

const tour = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 't1', name: 'Copa de Navidad', game: 'racing', status, roundDays: 3, size: status === 'signup' ? null : 8,
  signupUntil: ts(NOW + 2 * DAY), champion: null, ...extra,
})
const slot = (sid: string, a: string | null, b: string | null, extra: Record<string, unknown> = {}) => {
  const [round, index] = sid.slice(1).split('-').map(Number)
  return {
    id: sid, round, index, a, b, seedA: 1, seedB: 8, eloA: 1300, eloB: 1200, circuit: 'monaco',
    startedAt: ts(NOW - DAY), deadline: ts(NOW + 2 * DAY + HOUR), winner: null, how: null, matchId: null, ...extra,
  }
}

describe('textos del plazo', () => {
  it('una ronda de 3 días recién empezada dice 3 días (con 1 h de margen, como las reglas)', () => {
    expect(deadlineText(NOW + 3 * DAY, NOW)).toBe('quedan 3 días')
    expect(deadlineText(NOW + 3 * DAY - 5_000, NOW)).toBe('quedan 3 días')
    expect(deadlineText(NOW + 2 * DAY + 23 * HOUR, NOW)).toBe('quedan 3 días')
    expect(deadlineText(NOW + 2 * DAY + HOUR, NOW)).toBe('quedan 2 días')
  })

  it('días, un día, horas y vencido', () => {
    expect(deadlineText(NOW + 2 * DAY + HOUR, NOW)).toBe('quedan 2 días')
    expect(deadlineText(NOW + DAY + HOUR, NOW)).toBe('queda 1 día')
    expect(deadlineText(NOW + 5 * HOUR - 60_000, NOW)).toBe('quedan 5 h')
    expect(deadlineText(NOW + 20 * 60_000, NOW)).toBe('quedan 1 h')
    expect(deadlineText(NOW - 1, NOW)).toBe('plazo vencido')
  })
})

describe('tarjeta del torneo en el menú', () => {
  let el: HTMLElement
  let card: ReturnType<typeof mountTournamentCard>
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    h.slots.clear()
    h.entries.clear()
    h.match.clear()
    for (const f of [h.join, h.leave, h.race, h.deadline, h.flow, ...Object.values(h.un)]) f.mockClear()
    el = document.createElement('div')
    document.body.replaceChildren(el)
    card = mountTournamentCard(el, { uid: 'me', users, presence: { beto: 'online' } })
  })
  afterEach(() => {
    card.destroy()
    vi.useRealTimers()
    document.body.replaceChildren()
  })
  const text = () => el.textContent ?? ''
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label)
  const viewLink = () => [...el.querySelectorAll('a')].find((a) => a.textContent === 'Ver cuadro')

  it('el campeón vigente lleva 🏆 tras el nombre', () => {
    resetChampion()
    startChampion()
    const other = mountTournamentCard(el, { uid: 'me', users })
    h.open!(tour('signup'))
    h.entries.get('t1')!([{ uid: 'ana', at: ts(1) }, { uid: 'bea', at: ts(2) }])
    h.champion!('bea')
    expect(el.querySelector('.tc-entries')!.textContent).toBe('Ana, Bea 🏆')
    other.destroy()
    resetChampion()
  })

  it('sin torneo abierto no se muestra', () => {
    h.open!(null)
    expect(el.hidden).toBe(true)
    expect(text()).toBe('')
  })

  it('inscripción: nombre, plazo, inscritos y «Me apunto» / «Me borro»', async () => {
    h.open!(tour('signup'))
    h.entries.get('t1')!([{ uid: 'ana', at: ts(1) }, { uid: 'bea', at: ts(2) }])
    expect(el.hidden).toBe(false)
    expect(text()).toContain('Copa de Navidad')
    expect(text()).toContain('2 inscritos')
    expect(text()).toContain('Ana')
    expect(text()).toContain('Inscripción')
    button('Me apunto')!.click()
    await vi.waitFor(() => expect(h.join).toHaveBeenCalledWith('t1'))
    h.entries.get('t1')!([{ uid: 'ana', at: ts(1) }, { uid: 'me', at: ts(3) }])
    expect(button('Me apunto')).toBeUndefined()
    // Mientras se guarda, el botón queda desactivado.
    await vi.waitFor(() => expect(button('Me borro')!.disabled).toBe(false))
    button('Me borro')!.click()
    await vi.waitFor(() => expect(h.leave).toHaveBeenCalledWith('t1'))
    expect(viewLink()!.getAttribute('href')).toBe('#/torneo/t1')
  })

  it('mi cruce con tiempo: texto exacto, «Retar» con las opciones del cruce y «Ver cuadro»', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { deadline: ts(NOW + 3 * DAY - 5_000) }), slot('r0-1', 'ana', 'bea'), slot('r1-0', null, null), slot('r2-0', null, null)])
    expect(text()).toContain('Copa de Navidad · Cuartos: te toca contra Beto · quedan 3 días')
    expect(button('Pasar por plazo')).toBeUndefined()
    button('Retar')!.click()
    expect(h.flow).toHaveBeenCalledWith(expect.objectContaining({
      me: 'me',
      opponent: expect.objectContaining({ uid: 'beto', name: 'Beto' }),
      game: 'racing',
      options: { circuit: 'monaco', tournament: 't1', slot: 'r0-0' },
    }))
    expect(viewLink()).toBeDefined()
  })

  it('rival desconectado: «Beto no está conectado» en lugar de «Retar»', () => {
    card.update({ presence: { beto: 'offline' } })
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'beto', 'me')])
    expect(button('Retar')).toBeUndefined()
    expect(text()).toContain('Beto no está conectado')
    card.update({ presence: { beto: 'online' } })
    expect(button('Retar')).toBeDefined()
  })

  it('menos de un día: horas; plazo vencido: «Pasar por plazo»', async () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { deadline: ts(NOW + 3 * HOUR) })])
    expect(text()).toContain('te toca contra Beto · quedan 3 h')
    vi.setSystemTime(NOW + 4 * HOUR)
    vi.advanceTimersByTime(60_000)
    expect(text()).toContain('te toca contra Beto · plazo vencido')
    button('Pasar por plazo')!.click()
    await vi.waitFor(() => expect(h.deadline).toHaveBeenCalledWith('t1', 'r0-0'))
  })

  it('carrera anotada en curso: sin «Retar»', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { matchId: 'm1' })])
    h.match.get('m1')!({ status: 'active', players: ['beto', 'me'], reports: {}, options: {} })
    expect(button('Retar')).toBeUndefined()
    expect(text()).toContain('Carrera en curso')
  })

  it('abandono pendiente: texto exacto y sin «Retar»', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { matchId: 'm1' })])
    h.match.get('m1')!({ status: 'active', players: ['me', 'beto'], reports: { me: { winner: 'me', reason: 'abandon' } }, options: {} })
    expect(text()).toContain('Esperando a que Beto confirme el abandono · el admin puede decidir')
    expect(button('Retar')).toBeUndefined()
  })

  it('carrera anotada en empate: se puede volver a retar', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { matchId: 'm1' })])
    const r = { winner: 'draw', reason: 'normal' }
    h.match.get('m1')!({ status: 'applied', players: ['me', 'beto'], reports: { me: r, beto: r }, options: {} })
    expect(button('Retar')).toBeDefined()
    expect(h.race).not.toHaveBeenCalled()
  })

  it('carrera anotada ganada sin avance escrito: llama a advanceByRace una vez', () => {
    h.open!(tour('running'))
    const s = [slot('r0-0', 'me', 'beto', { matchId: 'm1' })]
    h.slots.get('t1')!(s)
    const r = { winner: 'me', reason: 'normal' }
    const m = { status: 'applied', players: ['me', 'beto'], reports: { me: r, beto: r }, options: {} }
    h.match.get('m1')!(m)
    h.match.get('m1')!(m)
    h.slots.get('t1')!(s)
    expect(h.race).toHaveBeenCalledTimes(1)
    expect(h.race).toHaveBeenCalledWith('t1', 'r0-0')
    expect(button('Retar')).toBeUndefined()
  })

  it('esperando rival: lo dice y no hay «Retar»', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { winner: 'me', how: 'race' }), slot('r1-0', 'me', null, { deadline: null, startedAt: null })])
    expect(text()).toContain('Copa de Navidad · Semifinal: esperando a tu rival')
    expect(button('Retar')).toBeUndefined()
  })

  it('eliminado: solo «Ver cuadro»', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { winner: 'beto', how: 'race' }), slot('r1-0', 'beto', null)])
    expect(text()).not.toContain('te toca')
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(viewLink()).toBeDefined()
  })

  it('torneo cancelado a mitad: la tarjeta desaparece sin romper', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { matchId: 'm1' })])
    h.open!(null)
    expect(el.hidden).toBe(true)
    expect(h.un.slots).toHaveBeenCalled()
    expect(h.un.match).toHaveBeenCalled()
    // Un snapshot tardío del torneo ya cerrado no pinta nada.
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto')])
    expect(el.hidden).toBe(true)
  })

  it('se borra un inscrito justo antes del sorteo: la tarjeta pasa a running sin romper', () => {
    h.open!(tour('signup'))
    h.entries.get('t1')!([{ uid: 'me', at: ts(1) }, { uid: 'beto', at: ts(2) }])
    h.entries.get('t1')!([{ uid: 'me', at: ts(1) }])
    h.open!(tour('running', { size: 2 }))
    h.slots.get('t1')!([])
    expect(el.hidden).toBe(false)
    expect(viewLink()).toBeDefined()
    h.slots.get('t1')!([slot('r0-0', 'me', 'ana')])
    expect(text()).toContain('Final: te toca contra Ana')
  })

  it('destroy corta las escuchas', () => {
    h.open!(tour('running'))
    h.slots.get('t1')!([slot('r0-0', 'me', 'beto', { matchId: 'm1' })])
    card.destroy()
    expect(h.un.open).toHaveBeenCalled()
    expect(h.un.slots).toHaveBeenCalled()
    expect(h.un.match).toHaveBeenCalled()
  })
})
