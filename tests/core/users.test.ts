import { describe, expect, it } from 'vitest'
import { DEFAULT_RATING } from '../../src/core/elo'
import { ratingOf, rankings } from '../../src/core/users'
import type { Rating, UserDoc } from '../../src/core/types'

const r = (elo: number, games: number): Rating => ({ elo, games, wins: 0, losses: 0, draws: 0 })
const user = (uid: string, ratings: UserDoc['ratings'] = {}): UserDoc =>
  ({ uid, name: uid, photoURL: null, avatar: null, ratings, lastMatchId: null }) as unknown as UserDoc

describe('ratingOf', () => {
  it('devuelve el rating por defecto si falta', () => {
    expect(ratingOf(user('a'), 'chess')).toEqual(DEFAULT_RATING)
    expect(ratingOf(user('a', { chess: r(1300, 3) }), 'chess').elo).toBe(1300)
  })
})

describe('rankings', () => {
  it('ordena por ELO descendente en un juego', () => {
    const us = [user('a', { chess: r(1100, 2) }), user('b', { chess: r(1400, 2) }), user('c')]
    const out = rankings(us, 'chess')
    expect(out.map((x) => x.user.uid)).toEqual(['b', 'a', 'c'])
    expect(out[0].value).toBe(1400)
    expect(out[0].rating?.elo).toBe(1400)
  })
  it('global: sin clasificar (null) al final', () => {
    const us = [
      user('nuevo', { chess: r(1500, 4) }), // < 5 partidas
      user('a', { chess: r(1300, 5) }),
      user('b', { chess: r(1350, 9) }),
    ]
    const out = rankings(us, 'global')
    expect(out.map((x) => x.user.uid)).toEqual(['b', 'a', 'nuevo'])
    expect(out[2].value).toBeNull()
  })
  it('empates: desempata por nombre', () => {
    const us = [user('zeta', { chess: r(1200, 2) }), user('alfa', { chess: r(1200, 2) })]
    expect(rankings(us, 'chess').map((x) => x.user.uid)).toEqual(['alfa', 'zeta'])
  })
})
