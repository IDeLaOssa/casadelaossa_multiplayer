import { beforeEach, describe, expect, it } from 'vitest'
import {
  createLowPass,
  loadSteerMode,
  pointerAngle,
  saveSteerMode,
  tiltAngle,
  tiltSteer,
  wheelAngleFromPointer,
  wheelSteer,
} from '../../../src/games/racing/steering'

describe('wheelSteer', () => {
  it('es lineal y se limita a ±90°', () => {
    expect(wheelSteer(45)).toBe(0.5)
    expect(wheelSteer(-200)).toBe(-1)
    expect(wheelSteer(0)).toBe(0)
  })
})

describe('tiltAngle', () => {
  it('vertical en reposo da 0 y de lado 90', () => {
    expect(tiltAngle(0, 9.8)).toBeCloseTo(0, 2)
    expect(tiltAngle(9.8, 0)).toBeCloseTo(90, 2)
  })
})

describe('tiltSteer', () => {
  it('zona muerta, saturación y tramo lineal', () => {
    expect(tiltSteer(3)).toBe(0)
    expect(tiltSteer(-3)).toBe(0)
    expect(tiltSteer(35)).toBe(1)
    expect(tiltSteer(-50)).toBe(-1)
    expect(tiltSteer(19.5)).toBeCloseTo(0.5, 2)
  })
})

describe('createLowPass', () => {
  it('responde a un escalón como un filtro exponencial', () => {
    const lp = createLowPass(80)
    expect(lp(1, 16)).toBeCloseTo(1 - Math.exp(-16 / 80), 6)
    let y = 0
    for (let i = 0; i < 29; i++) y = lp(1, 16)
    expect(y).toBeGreaterThan(0.99)
  })
})

describe('wheelAngleFromPointer', () => {
  it('un cuarto de vuelta horario desde arriba suma 90', () => {
    const start = pointerAngle(0, 0, 0, -10)
    expect(wheelAngleFromPointer(0, 0, 10, 0, 0, start)).toBeCloseTo(90, 6)
  })
  it('cruzar ±180° no da saltos', () => {
    const a = (deg: number) => {
      const r = (deg * Math.PI) / 180
      return [Math.sin(r) * 10, -Math.cos(r) * 10] as const
    }
    const [sx, sy] = a(170)
    const [ex, ey] = a(-170)
    const start = pointerAngle(0, 0, sx, sy)
    expect(wheelAngleFromPointer(0, 0, ex, ey, 0, start)).toBeCloseTo(20, 6)
  })
  it('parte del ángulo inicial', () => {
    expect(wheelAngleFromPointer(0, 0, 0, -10, 30, 0)).toBeCloseTo(30, 6)
  })
})

describe('modo guardado', () => {
  beforeEach(() => localStorage.clear())
  it('por defecto es wheel', () => {
    expect(loadSteerMode()).toBe('wheel')
  })
  it('recuerda el modo guardado', () => {
    saveSteerMode('tilt')
    expect(loadSteerMode()).toBe('tilt')
  })
  it('un valor desconocido vuelve a wheel', () => {
    localStorage.setItem('rc-steer', 'xyz')
    expect(loadSteerMode()).toBe('wheel')
  })
})
