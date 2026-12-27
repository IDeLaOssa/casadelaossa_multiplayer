import { describe, expect, it } from 'vitest'
import {
  HIT_BOOST_MIN_SPEED,
  MALLET_R,
  PUCK_MAX_SPEED,
  PUCK_R,
  RALLY_MAX,
  TABLE_H,
  TABLE_W,
  minHitSpeed,
  puckMaxSpeed,
  rallyLevel,
} from '../../../src/games/airhockey/config'
import { drift, initialWorld, step, type Side, type Vec, type World } from '../../../src/games/airhockey/physics'

const DT = 1 / 60
const SUM_R = PUCK_R + MALLET_R

const live = (puck: Partial<World['puck']>, rally = 0, host: Vec = { x: 250, y: 700 }): World => {
  const w = initialWorld()
  w.pauseMs = 0
  w.rally = rally
  Object.assign(w.puck, puck)
  Object.assign(w.mallets.host, host)
  return w
}
const at = (w: World, host: Vec): Record<Side, Vec> => ({ host, guest: { x: w.mallets.guest.x, y: w.mallets.guest.y } })
const speed = (b: { vx: number; vy: number }) => Math.hypot(b.vx, b.vy)
/** El mazo del anfitrión sube a `v` u/s contra un disco parado justo encima. */
const hitAt = (v: number, rally = 0) => {
  const w = live({ x: 250, y: 700 - SUM_R - 0.2, vx: 0, vy: 0 }, rally)
  return step(w, at(w, { x: 250, y: 700 - v * DT }), DT).world
}
/** Golpe de verdad, pero tan justo que sin la velocidad mínima el disco saldría más lento. */
const softHit = (rally: number) => hitAt(HIT_BOOST_MIN_SPEED + 10, rally)

describe('niveles del peloteo', () => {
  it('sube un nivel cada 6 golpes, como mucho 4', () => {
    expect([0, 5, 6, 11, 12, 18, 23, 24, 500, 999].map(rallyLevel)).toEqual([0, 0, 1, 1, 2, 3, 3, 4, 4, 4])
  })
  it('la velocidad máxima crece un 8 % por nivel y la mínima tras golpe es 380 + 60 por nivel', () => {
    for (let n = 0; n <= 4; n++) {
      expect(puckMaxSpeed(n)).toBeCloseTo(PUCK_MAX_SPEED * (1 + 0.08 * n))
      expect(minHitSpeed(n)).toBe(380 + 60 * n)
    }
  })
})

describe('contador de golpes', () => {
  it('el mundo empieza sin golpes', () => {
    expect(initialWorld().rally).toBe(0)
  })
  it('un golpe de mazo cuenta uno y el disco sale al menos a la velocidad mínima del nivel', () => {
    const r = softHit(0)
    expect(r.rally).toBe(1)
    expect(speed(r.puck)).toBeCloseTo(380, -1) // menos la fricción de lo que queda de tick
    expect(r.puck.vy).toBeLessThan(0)
  })
  it('un empujón suave cuenta, pero el disco sale con la física normal', () => {
    for (const v of [60, 100, HIT_BOOST_MIN_SPEED - 10]) {
      const r = hitAt(v)
      expect(r.rally).toBe(1)
      // v · (1 + restitución), menos la fricción de lo que queda de tick.
      expect(speed(r.puck)).toBeLessThanOrEqual(v * 1.95 + 1e-6)
      expect(speed(r.puck)).toBeGreaterThan(v * 1.9)
    }
  })
  it('el 6.º golpe ya sale con la mínima del nivel 1; el 24.º, con la del 4', () => {
    expect(speed(softHit(5).puck)).toBeCloseTo(440, -1)
    expect(speed(softHit(23).puck)).toBeCloseTo(620, -1)
  })
  it('mientras el mazo sigue pegado al disco es el mismo golpe', () => {
    let w = live({ x: 250, y: 700 - SUM_R - 2 })
    for (let i = 1; i <= 8; i++) {
      // El mazo persigue al disco sin separarse de él.
      w = step(w, at(w, { x: 250, y: w.puck.y + SUM_R - 1 }), DT).world
    }
    expect(w.rally).toBe(1)
  })
  it('un disco que rebota en un mazo parado no cuenta ni se acelera', () => {
    let w = live({ x: 250, y: 600, vx: 0, vy: 200 })
    for (let i = 0; i < 30; i++) w = step(w, at(w, { x: 250, y: 700 }), DT).world
    expect(w.puck.vy).toBeLessThan(0)
    expect(w.rally).toBe(0)
    expect(speed(w.puck)).toBeLessThan(380)
  })
  it('separarse y volver a golpear cuenta otro', () => {
    let w = softHit(0)
    for (let i = 0; i < 12; i++) w = step(w, at(w, { x: 250, y: 800 }), DT).world
    Object.assign(w.puck, { x: 250, y: w.mallets.host.y - SUM_R - 2, vx: 0, vy: 0 })
    w = step(w, at(w, { x: 250, y: w.mallets.host.y - 10 }), DT).world
    expect(w.rally).toBe(2)
  })
  it('no pasa de 999', () => {
    expect(softHit(RALLY_MAX).rally).toBe(999)
  })
  it('un gol lo reinicia', () => {
    const w = live({ x: 250, y: 10, vx: 0, vy: -900 }, 17, { x: 250, y: 800 })
    Object.assign(w.mallets.guest, { x: 60, y: 135 })
    let cur = w
    let goal: Side | null = null
    for (let i = 0; i < 10 && !goal; i++) {
      const r = step(cur, at(cur, { x: 250, y: 800 }), DT)
      cur = r.world
      goal = r.goal
    }
    expect(goal).toBe('host')
    expect(cur.rally).toBe(0)
  })
  it('es determinista y no muta la entrada', () => {
    const w = live({ x: 250, y: 700 - SUM_R - 2 }, 3)
    const before = structuredClone(w)
    const a = step(w, at(w, { x: 250, y: 690 }), DT)
    expect(a).toEqual(step(w, at(w, { x: 250, y: 690 }), DT))
    expect(w).toEqual(before)
  })
})

describe('velocidad máxima por nivel', () => {
  it('a nivel 4 el disco pasa del máximo base y no del suyo', () => {
    const w = live({ x: 250, y: 500, vx: 3000, vy: 0 }, 24, { x: 250, y: 800 })
    const v = speed(step(w, at(w, { x: 250, y: 800 }), DT).world.puck)
    expect(v).toBeGreaterThan(PUCK_MAX_SPEED * 1.25)
    expect(v).toBeLessThanOrEqual(puckMaxSpeed(4) + 1e-6)
  })
  it('drift respeta el nivel que se le pasa', () => {
    const b = { x: 100, y: 450, vx: 3000, vy: 0 }
    expect(speed(drift(b, DT, []))).toBeLessThanOrEqual(PUCK_MAX_SPEED)
    expect(speed(drift(b, DT, [], 24))).toBeGreaterThan(PUCK_MAX_SPEED * 1.25)
  })
  it.each(Array.from({ length: 24 }, (_, i) => i * 15))('a la máxima de nivel 4 no atraviesa un mazo (%i°), quieto ni de frente', (deg) => {
    const u = { x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) }
    const C = { x: 250, y: 675 }
    const v = puckMaxSpeed(4)
    for (const charge of [false, true]) {
      for (const off of [-40, -20, 0, 20, 40]) {
        const start = { x: C.x - u.x * 130 - u.y * off, y: C.y - u.y * 130 + u.x * off }
        let w = live({ ...start, vx: u.x * v, vy: u.y * v }, 24, charge ? { x: C.x + u.x * 120, y: C.y + u.y * 120 } : C)
        const target = charge ? { x: C.x - u.x * 600, y: C.y - u.y * 600 } : C
        for (let i = 0; i < 12; i++) {
          const before = w
          w = step(w, at(w, target), DT).world
          const m = w.mallets.host
          expect(Math.hypot(w.puck.x - m.x, w.puck.y - m.y)).toBeGreaterThanOrEqual(SUM_R - 1e-6)
          // Sin cruces: el disco no aparece al otro lado del mazo de un tick a otro.
          const a = { x: before.puck.x - before.mallets.host.x, y: before.puck.y - before.mallets.host.y }
          const b = { x: w.puck.x - m.x, y: w.puck.y - m.y }
          expect((a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))).toBeGreaterThan(-0.5)
          if (w.puck.x <= PUCK_R || w.puck.x >= TABLE_W - PUCK_R || w.puck.y >= TABLE_H - PUCK_R) break
        }
      }
    }
  })
})
