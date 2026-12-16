import { describe, expect, it } from 'vitest'
import { TABLE_COLORS } from '../../../src/games/airhockey/render'

describe('colores de la mesa', () => {
  it('la línea y el círculo central son azules, distintos del rojo del mazo rival', () => {
    expect(TABLE_COLORS.center).toBe(0x3b82f6)
    expect(TABLE_COLORS.center).not.toBe(TABLE_COLORS.rival)
    expect(TABLE_COLORS.center).not.toBe(TABLE_COLORS.rivalDark)
  })
})
