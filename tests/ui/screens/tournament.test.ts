import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  tour: null as null | ((t: unknown) => void),
  slots: null as null | ((l: unknown[]) => void),
  entries: null as null | ((l: unknown[]) => void),
  users: null as null | ((l: unknown[]) => void),
  un: { tour: vi.fn(), slots: vi.fn(), entries: vi.fn(), users: vi.fn() },
}))
const champion = vi.hoisted(() => ({ emit: null as null | ((uid: string | null) => void) }))
vi.mock('../../../src/core/tournaments', () => ({
  watchLatestChampion: (cb: (uid: string | null) => void) => {
    champion.emit = cb
    return () => {}
  },
  watchTournament: (_tid: string, cb: (t: unknown) => void) => {
    h.tour = cb
    return h.un.tour
  },
  watchSlots: (_tid: string, cb: (l: unknown[]) => void) => {
    h.slots = cb
    return h.un.slots
  },
  watchEntries: (_tid: string, cb: (l: unknown[]) => void) => {
    h.entries = cb
    return h.un.entries
  },
}))
vi.mock('../../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    h.users = cb
    return h.un.users
  },
}))

import { resetChampion, startChampion } from '../../../src/ui/champion'
import { mountTournament } from '../../../src/ui/screens/tournament'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const NAMES = ['Ana', 'Beto', 'Bea', 'Mario', 'Luis', 'Marta', 'Zoe', 'Iker', 'Nora', 'Pablo']
const people = NAMES.map((name, i) => ({ uid: `u${i + 1}`, name, avatar: null, ratings: {} }))

const tour = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 't1', name: 'Copa de Navidad', game: 'racing', status, roundDays: 3, size: status === 'signup' ? null : 16,
  signupUntil: ts(NOW + 2 * DAY), champion: null, ...extra,
})
type S = { id: string; round: number; index: number; a: string | null; b: string | null; circuit: string; winner: string | null; how: string | null; deadline: unknown; matchId: null }
const slot = (round: number, index: number, a: string | null, b: string | null, extra: Partial<S> = {}): S => ({
  id: `r${round}-${index}`, round, index, a, b, circuit: round === 3 ? 'alonso' : 'monaco', winner: null, how: null,
  deadline: a && b ? ts(NOW + 3 * DAY - 5_000) : null, matchId: null, ...extra,
})

/** 10 inscritos en 16 plazas: las 6 mejores cabezas, exentas. */
function bracket16(): S[] {
  const out: S[] = []
  const r0: Array<[string, string | null]> = [
    ['u1', null], ['u8', 'u9'], ['u4', null], ['u5', null], ['u3', null], ['u6', null], ['u7', 'u10'], ['u2', null],
  ]
  r0.forEach(([a, b], i) => out.push(slot(0, i, a, b, b === null ? { winner: a, how: 'bye' } : {})))
  out.push(slot(1, 0, 'u1', null), slot(1, 1, 'u4', 'u5'), slot(1, 2, 'u3', 'u6'), slot(1, 3, null, 'u2'))
  for (let i = 0; i < 2; i++) out.push(slot(2, i, null, null))
  out.push(slot(3, 0, null, null))
  return out
}

describe('pantalla del cuadro', () => {
  let c: HTMLElement
  let stop: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    for (const f of Object.values(h.un)) f.mockClear()
    c = document.createElement('div')
    document.body.replaceChildren(c)
    stop = mountTournament(c, { tid: 't1', uid: 'u4' })
    h.users!(people)
  })
  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })
  const text = () => c.textContent ?? ''

  it('el campeón vigente lleva 🏆, sin repetirlo en la final que ya tiene la copa', () => {
    resetChampion()
    startChampion()
    champion.emit!('u1')
    h.tour!(tour('finished', { size: 2, champion: 'u1' }))
    h.slots!([slot(0, 0, 'u1', 'u2', { winner: 'u1', how: 'race' })])
    stop()
    stop = mountTournament(c, { tid: 't1', uid: 'u4' })
    h.users!(people)
    h.tour!(tour('finished', { size: 2, champion: 'u1' }))
    h.slots!([slot(0, 0, 'u1', 'u2', { winner: 'u1', how: 'race' })])
    const winner = c.querySelector('.tb-player.is-winner')!
    expect(winner.querySelector('.tb-name')!.textContent + winner.querySelector('.tb-cup')!.textContent).toBe('Ana 🏆')
    h.tour!(tour('running', { size: 4 }))
    h.slots!([slot(0, 0, 'u1', 'u2'), slot(0, 1, 'u3', 'u4'), slot(1, 0, null, null)])
    expect(c.querySelector('.tb-name')!.textContent).toBe('Ana 🏆')
    resetChampion()
  })

  it('16 plazas: 4 columnas con sus nombres, exenciones, circuitos y mi cruce resaltado', () => {
    h.tour!(tour('running'))
    h.slots!(bracket16())
    const cols = [...c.querySelectorAll('.tb-round')]
    expect(cols).toHaveLength(4)
    expect(cols.map((col) => col.querySelector('h2')!.textContent)).toEqual(['Octavos', 'Cuartos', 'Semifinal', 'Final'])
    expect(cols.map((col) => col.querySelectorAll('.tb-slot').length)).toEqual([8, 4, 2, 1])
    const first = cols[0]!.querySelectorAll('.tb-slot')
    expect(first[0]!.textContent).toContain('Ana')
    expect(first[0]!.textContent).toContain('—')
    expect(first[0]!.textContent).toContain('exento')
    expect(first[1]!.textContent).toContain('Iker')
    expect(first[1]!.textContent).toContain('Nora')
    expect(first[1]!.textContent).toContain('quedan 3 días')
    expect(first[1]!.textContent).toContain('Mónaco')
    expect(cols[3]!.textContent).toContain('GP Fernando Alonso')
    const mine = [...c.querySelectorAll('.tb-slot.is-mine')].map((e) => (e as HTMLElement).dataset.slot)
    expect(mine).toEqual(['r0-2', 'r1-1'])
    expect(c.querySelector('.tb-rounds')).not.toBeNull()
  })

  it('cómo se decidió: carrera, plazo y admin, con el ganador marcado', () => {
    h.tour!(tour('running', { size: 4 }))
    h.slots!([
      slot(0, 0, 'u1', 'u2', { winner: 'u2', how: 'deadline' }),
      slot(0, 1, 'u3', 'u4', { winner: 'u3', how: 'admin' }),
      slot(1, 0, 'u2', 'u3', { circuit: 'alonso' }),
    ])
    const [a, b] = [...c.querySelectorAll('.tb-slot')]
    expect(a!.textContent).toContain('por plazo')
    expect(a!.querySelector('.is-winner')!.textContent).toContain('Beto')
    expect(b!.textContent).toContain('decidido por el admin')
    h.slots!([slot(0, 0, 'u1', 'u2', { winner: 'u1', how: 'race' }), slot(0, 1, 'u3', 'u4'), slot(1, 0, 'u1', null)])
    expect(c.querySelector('.tb-slot')!.textContent).toContain('carrera')
  })

  it('terminado: «Campeón: X» con 🏆', () => {
    h.tour!(tour('finished', { size: 2, champion: 'u1' }))
    h.slots!([slot(0, 0, 'u1', 'u2', { winner: 'u1', how: 'race', circuit: 'alonso' })])
    expect(c.querySelector('.tb-status')!.textContent).toBe('Campeón: Ana 🏆')
  })

  it('cancelado a mitad: «Cancelado» y el cuadro sigue a la vista', () => {
    h.tour!(tour('cancelled'))
    h.slots!(bracket16())
    expect(c.querySelector('.tb-status')!.textContent).toBe('Cancelado')
    expect(c.querySelectorAll('.tb-round')).toHaveLength(4)
  })

  it('cancelado en inscripción (sin cuadro): no rompe', () => {
    h.tour!(tour('cancelled', { size: null }))
    h.slots!([])
    expect(c.querySelector('.tb-status')!.textContent).toBe('Cancelado')
    expect(c.querySelectorAll('.tb-round')).toHaveLength(0)
  })

  it('inscripción: lista de inscritos', () => {
    h.tour!(tour('signup'))
    h.entries!([{ uid: 'u2', at: ts(1) }, { uid: 'u3', at: ts(2) }])
    expect(text()).toContain('2 inscritos')
    expect(text()).toContain('Beto')
    expect(text()).toContain('Bea')
  })

  it('torneo inexistente: lo dice', () => {
    h.tour!(null)
    expect(text()).toContain('No se ha encontrado el torneo')
  })

  it('al salir corta las escuchas', () => {
    h.tour!(tour('running'))
    stop()
    expect(h.un.tour).toHaveBeenCalled()
    expect(h.un.slots).toHaveBeenCalled()
    expect(h.un.users).toHaveBeenCalled()
    stop = () => {}
  })
})
