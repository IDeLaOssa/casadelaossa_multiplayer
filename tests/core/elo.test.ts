import { describe, expect, it } from 'vitest'
import { DEFAULT_RATING, applyResult, eloDelta, expectedScore, globalRating, kFactor } from '../../src/core/elo'

const strong = { ...DEFAULT_RATING, elo: 1700, games: 20 }
const weak = { ...DEFAULT_RATING, elo: 800, games: 20 }

describe('elo', () => {
  it('expectedScore', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5)
  })
  it('kFactor', () => {
    expect(kFactor(9)).toBe(40)
    expect(kFactor(10)).toBe(32)
  })
  it('eloDelta con mínimos y redondeo', () => {
    expect(eloDelta(strong, weak, 1)).toBe(1)
    expect(eloDelta(weak, strong, 0)).toBe(-1)
    expect(eloDelta(weak, strong, 1)).toBe(32)
    expect(eloDelta(strong, weak, 0)).toBe(-32)
    expect(eloDelta({ ...DEFAULT_RATING }, { ...DEFAULT_RATING }, 1)).toBe(20)
    expect(eloDelta({ ...DEFAULT_RATING }, { ...DEFAULT_RATING }, 0.5)).toBe(0)
  })
  it('applyResult', () => {
    const [a, b] = applyResult(DEFAULT_RATING, DEFAULT_RATING, 0.5)
    expect(a).toEqual({ elo: 1200, games: 1, wins: 0, losses: 0, draws: 1 })
    expect(b).toEqual({ elo: 1200, games: 1, wins: 0, losses: 0, draws: 1 })
    const [w, l] = applyResult(DEFAULT_RATING, DEFAULT_RATING, 1)
    expect(w).toEqual({ elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 })
    expect(l).toEqual({ elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 })
  })
  it('globalRating', () => {
    expect(globalRating({ chess: { ...DEFAULT_RATING, elo: 1300, games: 5 }, futsal: { ...DEFAULT_RATING, elo: 1500, games: 4 } })).toBe(1300)
    expect(globalRating({ chess: { ...DEFAULT_RATING, games: 4 } })).toBeNull()
  })
})
