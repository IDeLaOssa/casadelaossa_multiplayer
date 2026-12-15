import { describe, expect, it } from 'vitest'
import { clockAfter } from '../../../src/games/chess/clock'

describe('clockAfter', () => {
  it('resta lo gastado y suma el incremento a quien mueve', () => {
    expect(clockAfter([10_000, 15_000], 300_000, 3_000)).toEqual({ white: 293_000, black: 288_000 })
  })
  it('sin jugadas, ambos con el tiempo inicial', () => {
    expect(clockAfter([], 300_000, 3_000)).toEqual({ white: 300_000, black: 300_000 })
  })
  it('alterna blancas y negras', () => {
    expect(clockAfter([1_000, 2_000, 3_000], 60_000, 0)).toEqual({ white: 56_000, black: 58_000 })
  })
})
