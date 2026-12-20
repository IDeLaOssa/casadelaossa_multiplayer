import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchDoc } from '../../src/core/types'
const lm = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('../../src/core/matches', () => ({ listMatchesOf: lm.list }))

import { clearH2hCache, h2hLine, h2hText } from '../../src/ui/components/h2h-line'
import { headToHeadIn } from '../../src/ui/catalog'

const flush = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const match = (game: string, players: [string, string], winner: string | null | 'none'): MatchDoc =>
  ({
    game,
    players,
    status: winner === 'none' ? 'aborted' : 'applied',
    reports:
      winner === 'none'
        ? {}
        : {
            [players[0]]: { winner, reason: 'normal' },
            [players[1]]: { winner, reason: 'normal' },
          },
    eloDelta: winner === 'none' ? null : { [players[0]]: 5, [players[1]]: -5 },
  }) as unknown as MatchDoc

describe('headToHeadIn', () => {
  it('cuenta solo ese juego y ese rival, sin partidas sin resultado', () => {
    const list = [
      match('racing', ['ana', 'bea'], 'ana'),
      match('racing', ['bea', 'ana'], 'ana'),
      match('racing', ['ana', 'bea'], 'bea'),
      match('racing', ['ana', 'bea'], 'draw'),
      match('chess', ['ana', 'bea'], 'ana'),
      match('racing', ['ana', 'mario'], 'ana'),
      match('racing', ['ana', 'bea'], 'none'),
    ]
    expect(headToHeadIn(list, 'ana', 'bea', 'racing')).toEqual({ wins: 2, draws: 1, losses: 1 })
  })
  it('sin partidas → ceros', () => {
    expect(headToHeadIn([], 'ana', 'bea', 'racing')).toEqual({ wins: 0, draws: 0, losses: 0 })
  })
})

describe('h2hText', () => {
  it('sin partidas', () => expect(h2hText({ wins: 0, draws: 0, losses: 0 }, 'Carreras')).toBe('Primera vez en Carreras'))
  it('sin empates', () => expect(h2hText({ wins: 7, draws: 0, losses: 3 }, 'Carreras')).toBe('Historial en Carreras: 7–3'))
  it('un empate', () => expect(h2hText({ wins: 7, draws: 1, losses: 3 }, 'Carreras')).toBe('Historial en Carreras: 7–3 (1 empate)'))
  it('varios empates', () => expect(h2hText({ wins: 1, draws: 2, losses: 0 }, 'Ajedrez')).toBe('Historial en Ajedrez: 1–0 (2 empates)'))
  it('solo empates no es «primera vez»', () => expect(h2hText({ wins: 0, draws: 1, losses: 0 }, 'Ajedrez')).toBe('Historial en Ajedrez: 0–0 (1 empate)'))
})

describe('h2hLine', () => {
  it('se rellena al resolver load', async () => {
    const load = vi.fn().mockResolvedValue([match('racing', ['ana', 'bea'], 'ana')])
    const el = h2hLine({ me: 'ana', opp: 'bea', game: 'racing', load })
    expect(el.classList.contains('h2h-line')).toBe(true)
    expect(el.textContent).toBe('')
    await flush()
    expect(load).toHaveBeenCalledWith('ana')
    expect(el.textContent).toBe('Historial en Carreras: 1–0')
  })
  it('primera vez con historial vacío', async () => {
    const el = h2hLine({ me: 'ana', opp: 'bea', game: 'racing', load: async () => [] })
    await flush()
    expect(el.textContent).toBe('Primera vez en Carreras')
  })
  it('si load rechaza se queda vacío y no lanza', async () => {
    const el = h2hLine({ me: 'ana', opp: 'bea', game: 'racing', load: () => Promise.reject(new Error('sin red')) })
    await flush()
    expect(el.textContent).toBe('')
  })
  it('si load lanza síncronamente tampoco rompe', async () => {
    const el = h2hLine({
      me: 'ana',
      opp: 'bea',
      game: 'racing',
      load: () => {
        throw new Error('sin firebase')
      },
    })
    await flush()
    expect(el.textContent).toBe('')
  })
})

describe('lectura compartida (caché 60 s)', () => {
  beforeEach(() => {
    clearH2hCache()
    lm.list.mockReset()
  })
  it('dos líneas del mismo uid hacen una sola lectura, también concurrentes', async () => {
    lm.list.mockResolvedValue([])
    const a = h2hLine({ me: 'ana', opp: 'bea', game: 'racing' })
    const b = h2hLine({ me: 'ana', opp: 'mario', game: 'chess' })
    await flush()
    expect(lm.list).toHaveBeenCalledTimes(1)
    expect(lm.list).toHaveBeenCalledWith('ana', 1000)
    expect(a.textContent).toBe('Primera vez en Carreras')
    expect(b.textContent).toBe('Primera vez en Ajedrez')
  })
  it('tras un rechazo la siguiente llamada reintenta', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    lm.list.mockRejectedValueOnce(new Error('sin red')).mockResolvedValue([])
    const a = h2hLine({ me: 'ana', opp: 'bea', game: 'racing' })
    await flush()
    expect(a.textContent).toBe('')
    expect(err).toHaveBeenCalledTimes(1)
    const b = h2hLine({ me: 'ana', opp: 'bea', game: 'racing' })
    await flush()
    expect(lm.list).toHaveBeenCalledTimes(2)
    expect(b.textContent).toBe('Primera vez en Carreras')
    err.mockRestore()
  })
})
