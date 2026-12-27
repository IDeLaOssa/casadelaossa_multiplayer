import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_PARTICLES, PARTICLE_MS, createJuice } from '../../../src/games/court/juice'

const full = { shake: { px: 10, ms: 260 }, freezeMs: 90, vibrateMs: 40, burst: { x: 100, y: 50, color: 0xff0000 } }
const mag = (p: { x: number; y: number }) => Math.hypot(p.x, p.y)
afterEach(() => vi.unstubAllGlobals())

describe('juice', () => {
  it('sin sucesos no hace nada', () => {
    const j = createJuice(() => false)
    expect(j.offset(0)).toEqual({ x: 0, y: 0 })
    expect(j.frozen(0)).toBe(false)
    expect(j.particles(0)).toEqual([])
  })

  it('la sacudida no pasa de su amplitud, se apaga y termina', () => {
    const j = createJuice(() => false)
    j.add({ shake: { px: 10, ms: 260 } }, 1000)
    const at = (from: number, to: number) => {
      let max = 0
      for (let t = from; t < to; t += 4) max = Math.max(max, mag(j.offset(1000 + t)))
      return max
    }
    expect(at(0, 260)).toBeLessThanOrEqual(10)
    expect(at(0, 60)).toBeGreaterThan(5)
    expect(at(200, 260)).toBeLessThan(at(0, 60))
    expect(j.offset(1260)).toEqual({ x: 0, y: 0 })
  })

  it('la micropausa dura lo pedido', () => {
    const j = createJuice(() => false)
    j.add({ freezeMs: 90 }, 0)
    expect(j.frozen(89)).toBe(true)
    expect(j.frozen(90)).toBe(false)
  })

  it('las partículas salen del punto, no pasan de 24 y desaparecen', () => {
    const j = createJuice(() => false)
    j.add({ burst: { x: 100, y: 50, color: 7, count: 500 } }, 0)
    const first = j.particles(0)
    expect(first).toHaveLength(MAX_PARTICLES)
    expect(MAX_PARTICLES).toBe(24)
    expect(first.every((p) => p.x === 100 && p.y === 50 && p.color === 7 && p.alpha === 1)).toBe(true)
    const later = j.particles(PARTICLE_MS / 2)
    expect(later.every((p) => Math.hypot(p.x - 100, p.y - 50) > 5 && p.alpha < 1)).toBe(true)
    expect(j.particles(PARTICLE_MS)).toEqual([])
  })

  it('vibra lo pedido y aguanta que no se pueda', () => {
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { vibrate })
    createJuice(() => false).add({ vibrateMs: 40 }, 0)
    expect(vibrate).toHaveBeenCalledWith(40)
    vi.stubGlobal('navigator', {})
    expect(() => createJuice(() => false).add(full, 0)).not.toThrow()
    vi.stubGlobal('navigator', { vibrate: () => { throw new Error('no') } })
    expect(() => createJuice(() => false).add(full, 0)).not.toThrow()
  })

  it('con movimiento reducido no hay sacudida, pausa, partículas ni vibración', () => {
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { vibrate })
    const j = createJuice(() => true)
    j.add(full, 0)
    expect(j.offset(10)).toEqual({ x: 0, y: 0 })
    expect(j.frozen(10)).toBe(false)
    expect(j.particles(10)).toEqual([])
    expect(vibrate).not.toHaveBeenCalled()
  })
})
