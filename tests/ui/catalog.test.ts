import { describe, expect, it } from 'vitest'
import { GAME_CATALOG, gameName } from '../../src/ui/catalog'

describe('catálogo de juegos', () => {
  it('ya no lista billar ni fútbol de cartas, pero gameName devuelve su id', () => {
    const ids = GAME_CATALOG.map((g) => g.id)
    expect(ids).toEqual(['chess', 'futsal', 'basketball', 'racing', 'airhockey'])
    expect(gameName('billiards')).toBe('billiards')
    expect(gameName('cardsoccer')).toBe('cardsoccer')
  })
})
