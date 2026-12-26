import { beforeEach, describe, expect, it } from 'vitest'
import {
  STICK_RADIUS_PX,
  createLowPass,
  createStickSteer,
  followBase,
  loadSteerMode,
  pointerAngle,
  saveSteerMode,
  tiltAngle,
  tiltSteer,
  wheelAngleFromPointer,
  wheelSteer,
} from '../../../src/games/racing/steering'
import { newCar, stepCar } from '../../../src/games/racing/car'
import { newProgress, updateProgress } from '../../../src/games/racing/race'
import { CIRCUIT_IDS, TRACKS } from '../../../src/games/racing/tracks'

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

describe('createStickSteer', () => {
  const RIGHT = 0
  const DOWN = Math.PI / 2
  const LEFT = Math.PI
  const UP = -Math.PI / 2
  /** Coche que avanza (o retrocede) a 300 u/s mirando a `angle`. */
  const going = (angle: number, v = 300) => ({ angle, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v })

  it('suelto o ya alineado, recto', () => {
    expect(createStickSteer()(null, going(DOWN))).toBe(0)
    expect(createStickSteer()(DOWN, going(DOWN))).toBeCloseTo(0)
  })
  it('gira hacia donde se empuja en la pantalla, vaya el coche hacia arriba o hacia abajo', () => {
    expect(createStickSteer()(RIGHT, going(UP))).toBe(1)
    // Bajando, la derecha de la pantalla es la izquierda del coche.
    expect(createStickSteer()(RIGHT, going(DOWN))).toBe(-1)
    expect(createStickSteer()(LEFT, going(DOWN))).toBe(1)
  })
  it('con poca diferencia gira en proporción', () => {
    const v = createStickSteer()(0.1, going(0))
    expect(v).toBeGreaterThan(0.2)
    expect(v).toBeLessThan(0.8)
  })
  it('cruza ±180° por el camino corto', () => {
    expect(createStickSteer()(-3.0, going(3.0))).toBe(1)
    expect(createStickSteer()(3.0, going(-3.0))).toBe(-1)
  })
  it('apuntando hacia atrás mantiene el lado elegido', () => {
    const st = createStickSteer()
    expect(st(Math.PI - 0.05, going(0))).toBe(1)
    expect(st(-Math.PI + 0.05, going(0))).toBe(1)
  })
  it('marcha atrás invierte el volante: el morro sigue yendo hacia el joystick', () => {
    expect(createStickSteer()(DOWN, going(RIGHT, -100))).toBe(-1)
  })
  it.each(CIRCUIT_IDS)('apuntando a la pista se completa una vuelta en %s', (id) => {
    const t = TRACKS[id]
    const st = createStickSteer()
    let c = newCar(t, 0)
    let p = newProgress(t, c)
    for (let n = 0; n < 60 * 90 && p.finishMs === null; n++) {
      const speed = Math.hypot(c.vx, c.vy)
      const ahead = Math.round((60 + 0.7 * speed) / (t.length / t.pts.length))
      const g = t.pts[(p.i + ahead) % t.pts.length]!
      const want = Math.atan2(g.y - c.y, g.x - c.x)
      const off = Math.abs(Math.atan2(Math.sin(want - c.angle), Math.cos(want - c.angle)))
      c = stepCar(c, { throttle: off > 0.7 && speed > 250 ? -1 : 1, steer: st(want, c), handbrake: false }, t, 1 / 60, p.i)
      p = updateProgress(p, t, c, (n * 1000) / 60, 1)
    }
    expect(p.finishMs).not.toBeNull()
  })
})

describe('followBase', () => {
  it('no se mueve dentro del recorrido y sigue al pulgar fuera de él', () => {
    expect(followBase(0, 0, 30, 0)).toEqual([0, 0])
    const [x, y] = followBase(0, 0, 100, 0)
    expect(x).toBeCloseTo(100 - STICK_RADIUS_PX)
    expect(y).toBeCloseTo(0)
  })
})
