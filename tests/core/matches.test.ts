import { describe, expect, it } from 'vitest'
import { reportsAgree, scoreFor } from '../../src/core/matches'

describe('reportsAgree', () => {
  it('true con el mismo ganador aunque la razón difiera', () => {
    expect(reportsAgree({ winner: 'a', reason: 'timeout' }, { winner: 'a', reason: 'resign' })).toBe(true)
    expect(reportsAgree({ winner: 'draw', reason: 'normal' }, { winner: 'draw', reason: 'normal' })).toBe(true)
    expect(reportsAgree({ winner: 'a', reason: 'normal', score: '1-0' }, { winner: 'a', reason: 'normal' })).toBe(true)
  })
  it('false con ganadores distintos', () => {
    expect(reportsAgree({ winner: 'a', reason: 'normal' }, { winner: 'b', reason: 'normal' })).toBe(false)
    expect(reportsAgree({ winner: 'a', reason: 'normal' }, { winner: 'draw', reason: 'normal' })).toBe(false)
  })
})

describe('scoreFor', () => {
  it('1 si gana, 0 si pierde, 0.5 en tablas', () => {
    expect(scoreFor('a', { winner: 'a', reason: 'normal' })).toBe(1)
    expect(scoreFor('b', { winner: 'a', reason: 'resign' })).toBe(0)
    expect(scoreFor('a', { winner: 'draw', reason: 'normal' })).toBe(0.5)
  })
})
