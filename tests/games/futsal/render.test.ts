import { describe, expect, it } from 'vitest'
import { PITCH_COLORS, createPitchRenderer } from '../../../src/games/futsal/render'

describe('capa de dibujo del fútbol sala', () => {
  it('exporta createPitchRenderer', () => {
    expect(typeof createPitchRenderer).toBe('function')
  })

  it('mi jugador, el rival y los porteros tienen colores distintos', () => {
    const cs = [PITCH_COLORS.mine, PITCH_COLORS.rival, PITCH_COLORS.keeper]
    expect(new Set(cs).size).toBe(3)
  })
})
