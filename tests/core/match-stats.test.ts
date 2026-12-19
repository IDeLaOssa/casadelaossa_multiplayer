import { beforeEach, describe, expect, it } from 'vitest'
import { loadMatchStats, pct, saveMatchStats } from '../../src/core/match-stats'

describe('match-stats', () => {
  beforeEach(() => sessionStorage.clear())

  it('guarda y carga (ida y vuelta)', () => {
    const s = { rows: [{ label: 'Goles', me: '3', opp: '1' }] }
    saveMatchStats('m1', s)
    expect(loadMatchStats('m1')).toEqual(s)
  })

  it('sin datos, JSON roto o forma rara → null', () => {
    expect(loadMatchStats('nada')).toBeNull()
    sessionStorage.setItem('match-stats:m2', '{no json')
    expect(loadMatchStats('m2')).toBeNull()
    sessionStorage.setItem('match-stats:m3', JSON.stringify({ rows: [{ label: 1 }] }))
    expect(loadMatchStats('m3')).toBeNull()
    sessionStorage.setItem('match-stats:m4', JSON.stringify({ rows: 'x' }))
    expect(loadMatchStats('m4')).toBeNull()
    sessionStorage.setItem('match-stats:m5', 'null')
    expect(loadMatchStats('m5')).toBeNull()
  })

  it('pct', () => {
    expect(pct(4, 7)).toBe('57 %')
    expect(pct(0, 0)).toBe('—')
  })
})
