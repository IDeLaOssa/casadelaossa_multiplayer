import { describe, expect, it } from 'vitest'
import type { MatchDoc, UserDoc } from '../../src/core/types'
import { headToHead, outcomeFor } from '../../src/ui/catalog'
import { sortFriends } from '../../src/ui/friends'

const u = (uid: string, name: string): UserDoc => ({ uid, name } as unknown as UserDoc)

describe('sortFriends', () => {
  it('excluye al propio usuario y ordena libre → jugando → desconectado, luego por nombre', () => {
    const users = [u('me', 'Yo'), u('a', 'Zoe'), u('b', 'ana'), u('c', 'Bea'), u('d', 'Carlos'), u('e', 'Álvaro'), u('f', 'Dani')]
    const presence = { me: 'online', a: 'online', b: 'playing', c: 'offline', d: 'playing', e: 'online' } as const
    const out = sortFriends(users, presence, 'me')
    expect(out.map((f) => [f.user.uid, f.state])).toEqual([
      ['e', 'online'], // Álvaro
      ['a', 'online'], // Zoe
      ['b', 'playing'], // ana
      ['d', 'playing'], // Carlos
      ['c', 'offline'], // Bea
      ['f', 'offline'], // Dani: sin entrada en presencia = desconectado
    ])
  })

  it('no modifica la lista original', () => {
    const users = [u('b', 'B'), u('a', 'A')]
    sortFriends(users, {}, 'x')
    expect(users.map((x) => x.uid)).toEqual(['b', 'a'])
  })
})

const m = (over: Partial<MatchDoc>): MatchDoc =>
  ({ game: 'chess', players: ['a', 'b'], status: 'applied', reports: {}, eloDelta: null, ...over }) as MatchDoc

describe('outcomeFor y headToHead', () => {
  it('usa los reportes si coinciden y el signo del ELO si la resolvió el admin', () => {
    const agreed = m({ reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'a', reason: 'normal' } }, eloDelta: { a: 20, b: -20 } })
    expect(outcomeFor(agreed, 'a')).toBe('win')
    expect(outcomeFor(agreed, 'b')).toBe('loss')
    const admin = m({ reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'b', reason: 'normal' } }, eloDelta: { a: -20, b: 20 } })
    expect(outcomeFor(admin, 'b')).toBe('win')
    const drawn = m({ reports: { a: { winner: 'draw', reason: 'normal' }, b: { winner: 'draw', reason: 'normal' } }, eloDelta: { a: 0, b: 0 } })
    expect(outcomeFor(drawn, 'a')).toBe('draw')
    expect(outcomeFor(m({ status: 'disputed' }), 'a')).toBeNull()
    // Tablas del admin con ratings distintos (+10/−8): manda resolution, no el signo.
    const adminDraw = m({ reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'b', reason: 'normal' } }, eloDelta: { a: 10, b: -8 }, resolution: 'draw' })
    expect(outcomeFor(adminDraw, 'a')).toBe('draw')
    expect(outcomeFor(adminDraw, 'b')).toBe('draw')
    const adminWinB = m({ reports: {}, eloDelta: { a: -20, b: 20 }, resolution: 'b' })
    expect(outcomeFor(adminWinB, 'b')).toBe('win')
    expect(outcomeFor(adminWinB, 'a')).toBe('loss')
  })

  it('cuenta V/E/D por rival solo con partidas aplicadas', () => {
    const win = m({ reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'a', reason: 'normal' } } })
    const draw = m({ reports: { a: { winner: 'draw', reason: 'normal' }, b: { winner: 'draw', reason: 'normal' } } })
    const vsC = m({ players: ['c', 'a'], reports: { a: { winner: 'c', reason: 'resign' }, c: { winner: 'c', reason: 'resign' } } })
    const t = headToHead([win, win, draw, vsC, m({ status: 'disputed' }), m({ status: 'annulled' })], 'a')
    expect(t.get('b')).toEqual({ rival: 'b', wins: 2, draws: 1, losses: 0 })
    expect(t.get('c')).toEqual({ rival: 'c', wins: 0, draws: 0, losses: 1 })
  })
})
