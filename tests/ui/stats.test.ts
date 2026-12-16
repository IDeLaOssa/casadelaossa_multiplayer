import { describe, it, expect } from 'vitest'
import type { Timestamp } from 'firebase/firestore'
import type { GameId } from '../../src/core/contracts'
import type { UserDoc } from '../../src/core/types'
import type { MatchWithId } from '../../src/core/matches'
import { currentStreak, trend, eloSeries, tickerItems, totalRecord, wrapIndex } from '../../src/ui/stats'

const ts = (n: number) => ({ toMillis: () => n }) as unknown as Timestamp

type Opts = {
  id: string
  game?: GameId
  players?: [string, string]
  winner: string | 'draw'
  delta?: number // cambio del ganador (el rival recibe el opuesto)
  at: number
  status?: MatchWithId['status']
  resolution?: string
  noDelta?: boolean
}

function mm(o: Opts): MatchWithId {
  const players = o.players ?? ['ana', 'luis']
  const [p0, p1] = players
  const d = o.delta ?? 0
  const eloDelta =
    o.noDelta ? null : o.winner === 'draw' ? { [p0]: 0, [p1]: 0 } : { [o.winner]: d, [o.winner === p0 ? p1 : p0]: -d }
  const reports = o.resolution
    ? { [p0]: { winner: p0, reason: 'normal' }, [p1]: { winner: p1, reason: 'normal' } }
    : { [p0]: { winner: o.winner, reason: 'normal' }, [p1]: { winner: o.winner, reason: 'normal' } }
  return {
    id: o.id,
    game: o.game ?? 'chess',
    players,
    options: {},
    challengeId: 'c',
    status: o.status ?? 'applied',
    reports,
    eloDelta,
    resolution: o.resolution,
    createdAt: ts(o.at),
    finishedAt: ts(o.at),
  } as unknown as MatchWithId
}

describe('currentStreak', () => {
  it('cuenta victorias seguidas hasta la primera derrota', () => {
    const ms = [
      mm({ id: '1', winner: 'ana', delta: 5, at: 3 }),
      mm({ id: '2', winner: 'ana', delta: 5, at: 2 }),
      mm({ id: '3', winner: 'luis', delta: 5, at: 1 }),
    ]
    expect(currentStreak(ms, 'ana')).toBe(2)
  })
  it('unas tablas cortan la racha', () => {
    const ms = [mm({ id: '1', winner: 'draw', at: 2 }), mm({ id: '2', winner: 'ana', delta: 5, at: 1 })]
    expect(currentStreak(ms, 'ana')).toBe(0)
  })
  it('ignora partidas anuladas', () => {
    const ms = [
      mm({ id: '1', winner: 'ana', delta: 5, at: 3 }),
      mm({ id: '2', winner: 'luis', delta: 5, at: 2, status: 'annulled' }),
      mm({ id: '3', winner: 'ana', delta: 5, at: 1 }),
    ]
    expect(currentStreak(ms, 'ana')).toBe(2)
  })
  it('ordena por fecha aunque lleguen desordenadas', () => {
    const ms = [mm({ id: '3', winner: 'luis', delta: 5, at: 1 }), mm({ id: '1', winner: 'ana', delta: 5, at: 3 })]
    expect(currentStreak(ms, 'ana')).toBe(1)
  })
  it('sin partidas es 0', () => {
    expect(currentStreak([], 'ana')).toBe(0)
  })
})

describe('trend', () => {
  it('suma los cambios dentro de la ventana', () => {
    const ms = [
      mm({ id: '1', winner: 'ana', delta: 18, at: 100 }),
      mm({ id: '2', winner: 'luis', delta: 6, at: 200 }),
      mm({ id: '3', winner: 'ana', delta: 30, at: 10 }),
    ]
    expect(trend(ms, 'ana', 'chess', 50)).toBe(12)
  })
  it('ignora otro juego', () => {
    const ms = [mm({ id: '1', game: 'billiards', winner: 'ana', delta: 18, at: 100 })]
    expect(trend(ms, 'ana', 'chess', 0)).toBeNull()
  })
  it('sin partidas devuelve null', () => {
    expect(trend([], 'ana', 'chess', 0)).toBeNull()
  })
})

describe('eloSeries', () => {
  it('reconstruye la serie hacia atrás', () => {
    const ms = [
      mm({ id: '3', winner: 'ana', delta: 15, at: 3 }),
      mm({ id: '1', winner: 'ana', delta: 20, at: 1 }),
      mm({ id: '2', winner: 'luis', delta: 10, at: 2 }),
    ]
    expect(eloSeries(ms, 'ana', 'chess', 1225)).toEqual([1200, 1220, 1210, 1225])
  })
  it('sin partidas devuelve solo el actual', () => {
    expect(eloSeries([], 'ana', 'chess', 1200)).toEqual([1200])
  })
})

describe('tickerItems', () => {
  const names = new Map([
    ['ana', 'Ana'],
    ['luis', 'Luis'],
    ['pablo', 'Pablo'],
  ])
  it('victoria con el cambio del ganador', () => {
    expect(tickerItems([mm({ id: '1', winner: 'ana', delta: 18, at: 1 })], names)).toEqual([
      'ANA GANA A LUIS · AJEDREZ · +18',
    ])
  })
  it('tablas', () => {
    expect(tickerItems([mm({ id: '1', winner: 'draw', at: 1 })], names)).toEqual([
      'TABLAS ENTRE ANA Y LUIS · AJEDREZ',
    ])
  })
  it('nombre desconocido es ¿?', () => {
    const out = tickerItems([mm({ id: '1', winner: 'ana', delta: 18, at: 1 })], new Map([['ana', 'Ana']]))
    expect(out[0]).toBe('ANA GANA A ¿? · AJEDREZ · +18')
  })
  it('resolución del admin decide el ganador', () => {
    const m = mm({ id: '1', winner: 'luis', delta: 12, at: 1, resolution: 'luis' })
    expect(tickerItems([m], names)).toEqual(['LUIS GANA A ANA · AJEDREZ · +12'])
  })
  it('salta partidas sin eloDelta o no aplicadas', () => {
    const ms = [
      mm({ id: '1', winner: 'ana', at: 3, noDelta: true }),
      mm({ id: '2', winner: 'ana', delta: 5, at: 2, status: 'annulled' }),
    ]
    expect(tickerItems(ms, names)).toEqual([])
  })
  it('máximo 10 resultados, los más recientes', () => {
    const ms = Array.from({ length: 12 }, (_, i) => mm({ id: String(i), winner: 'draw', at: i }))
    expect(tickerItems(ms, names)).toHaveLength(10)
  })
  it('añade rachas de 3 o más', () => {
    const ms = [1, 2, 3].map((i) =>
      mm({ id: String(i), players: ['pablo', 'luis'], winner: 'pablo', delta: 5, at: i }),
    )
    expect(tickerItems(ms, names)).toContain('PABLO, RACHA DE 3 VICTORIAS')
  })
})

describe('totalRecord', () => {
  it('suma todos los juegos', () => {
    const user = {
      ratings: {
        chess: { elo: 1200, games: 6, wins: 3, draws: 1, losses: 2 },
        billiards: { elo: 1200, games: 1, wins: 1, draws: 0, losses: 0 },
      },
    } as unknown as UserDoc
    expect(totalRecord(user)).toEqual({ wins: 4, draws: 1, losses: 2 })
  })
})

describe('wrapIndex', () => {
  it('da la vuelta en ambos sentidos', () => {
    expect(wrapIndex(-1, 7)).toBe(6)
    expect(wrapIndex(7, 7)).toBe(0)
  })
})
