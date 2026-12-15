import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  match: null as null | ((m: unknown) => void),
  finish: vi.fn(),
  mount: vi.fn(),
}))
vi.mock('../../src/core/matches', () => ({
  watchMatch: (_id: string, cb: (m: unknown) => void) => {
    h.match = cb
    return () => {}
  },
  claimAbandon: vi.fn(async () => {}),
}))
vi.mock('../../src/core/presence', () => ({
  setPlaying: vi.fn(async () => {}),
  watchPresence: () => () => {},
}))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([
      { uid: 'a', name: 'Ana', avatar: null, ratings: {} },
      { uid: 'b', name: 'Bea', avatar: null, ratings: {} },
    ])
    return () => {}
  },
  ratingOf: () => ({ elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 }),
}))
vi.mock('../../src/core/session', () => ({
  createMatchSession: () => ({ finish: h.finish, net: { close() {} } }),
}))
vi.mock('../../src/games/registry', () => ({
  getGame: () => ({ id: 'chess', name: 'Ajedrez', mode: 'turns', mount: h.mount }),
}))
vi.mock('../../src/input/keyboard-mouse', () => ({
  createKeyboardMouseInput: () => ({ get: () => 0, destroy() {} }),
}))

import { opponentReportToAccept, render } from '../../src/ui/screens/match'

const base = (reports: MatchDoc['reports']): MatchDoc =>
  ({ game: 'chess', players: ['a', 'b'], options: {}, challengeId: 'c', status: 'active', reports, eloDelta: null, createdAt: null, finishedAt: null }) as unknown as MatchDoc

describe('opponentReportToAccept', () => {
  it('acepta la rendición del rival (me nombra ganador)', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'a', reason: 'resign' } }), 'a')).toEqual({ winner: 'me', reason: 'resign' })
  })
  it('no acepta una "rendición" que me da por perdedor (reporte falsificado)', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'resign' } }), 'a')).toBeNull()
  })
  it('nunca concede un abandono con la partida a la vista', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'abandon' } }), 'a')).toBeNull()
  })
  it('ignora otros motivos, mi propio reporte y partidas no activas', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'timeout' } }), 'a')).toBeNull()
    expect(opponentReportToAccept(base({ b: { winner: 'a', reason: 'resign' }, a: { winner: 'a', reason: 'resign' } }), 'a')).toBeNull()
    expect(opponentReportToAccept({ ...base({ b: { winner: 'a', reason: 'resign' } }), status: 'finished' }, 'a')).toBeNull()
  })
})

describe('pantalla de partida: reporte del rival', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.finish.mockReset()
    h.mount.mockReset().mockReturnValue({ destroy() {} })
  })
  afterEach(() => document.body.replaceChildren())

  it('un abandono reclamado por el rival no me hace perder mientras juego', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    h.match!(base({ b: { winner: 'b', reason: 'abandon' } }))
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })

  it('una "rendición" que me da por perdedor no se confirma', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    h.match!(base({ b: { winner: 'b', reason: 'resign' } }))
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })

  it('la rendición real del rival se acepta, también si ya estaba al montar', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({ b: { winner: 'a', reason: 'resign' } }))
    expect(h.mount).toHaveBeenCalled()
    expect(h.finish).toHaveBeenCalledWith({ winner: 'me', reason: 'resign' })
    stop()
  })
})
