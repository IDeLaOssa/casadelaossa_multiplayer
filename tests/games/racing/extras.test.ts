import { describe, expect, it } from 'vitest'
import { boostSeconds, bumpCar, inDraft, stepCar, type Car, type CarInput } from '../../../src/games/racing/car'
import {
  BOOST_ACCEL,
  BOOST_MIN_CHARGE,
  BOOST_SPEED_FACTOR,
  DRAFT_HOLD_S,
  DRAFT_SPEED_FACTOR,
  DRIFT_FILL_S,
  MAX_SPEED,
  OFF_MAX_SPEED,
} from '../../../src/games/racing/config'
import { buildTrack, type Track, type Vec } from '../../../src/games/racing/track'

const DT = 1 / 60
const R = 3000

/** Anillo muy ancho: se puede derrapar sin salirse. */
function ring(width = 2000, runoff = 300): Track {
  const center: Vec[] = []
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2
    center.push({ x: Math.cos(a) * R, y: Math.sin(a) * R })
  }
  return buildTrack({ id: 'indianapolis', name: 'Prueba', tagline: '', center, width, runoff, base: 'asphalt', theme: 'oval', car: 'f1' })
}

const t = ring()
const GO: CarInput = { throttle: 1, steer: 0, handbrake: false }
const DRIFT: CarInput = { throttle: 1, steer: 1, handbrake: true }
const car = (over: Partial<Car> = {}): Car => ({ x: R, y: 0, vx: 0, vy: 500, angle: Math.PI / 2, skid: 0, ...over })
const speed = (c: Car) => Math.hypot(c.vx, c.vy)
function run(c: Car, inp: CarInput, steps: number, track = t): Car {
  for (let i = 0; i < steps; i++) c = stepCar(c, inp, track, DT)
  return c
}

describe('carga por derrape', () => {
  it('derrapando deprisa se carga, y se llena en DRIFT_FILL_S de derrape', () => {
    let c = car()
    let drifting = 0
    for (let i = 0; i < 200 && (c.charge ?? 0) < 1; i++) {
      const before = c.charge ?? 0
      // Giro a medias: se mantiene el derrape sin perder la velocidad.
      c = stepCar(c, { ...DRIFT, steer: 0.5 }, t, DT)
      if ((c.charge ?? 0) > before) drifting++
    }
    expect(c.charge).toBeCloseTo(1)
    expect(drifting * DT).toBeCloseTo(DRIFT_FILL_S, 1)
  })

  it('no carga sin freno de mano, despacio ni sin deslizar', () => {
    expect(run(car(), { throttle: 1, steer: 1, handbrake: false }, 60).charge ?? 0).toBe(0)
    expect(run(car({ vy: 150 }), { throttle: 0, steer: 1, handbrake: true }, 30).charge ?? 0).toBe(0)
    expect(run(car(), { throttle: 1, steer: 0, handbrake: true }, 30).charge ?? 0).toBe(0)
  })

  it('soltar con menos del umbral pierde la carga sin turbo', () => {
    const c = stepCar(car({ charge: BOOST_MIN_CHARGE - 0.01 }), GO, t, DT)
    expect(c.boost ?? 0).toBe(0)
    expect(c.charge ?? 0).toBe(0)
  })

  it('el turbo dura de 0,5 a 1,1 s según la carga', () => {
    expect(boostSeconds(BOOST_MIN_CHARGE)).toBeCloseTo(0.5)
    expect(boostSeconds(1)).toBeCloseTo(1.1)
    for (const charge of [BOOST_MIN_CHARGE, 0.7, 1]) {
      let c = car({ charge })
      let n = 0
      do {
        c = stepCar(c, GO, t, DT)
        if ((c.boost ?? 0) > 0) n++
      } while ((c.boost ?? 0) > 0 && n < 200)
      expect((n + 1) * DT).toBeCloseTo(boostSeconds(charge), 1)
    }
  })

  it('mientras se sigue apretando el freno de mano no salta el turbo', () => {
    expect(run(car({ charge: 0.8 }), DRIFT, 5).boost ?? 0).toBe(0)
  })

  it('salirse de la pista pierde la carga y el turbo', () => {
    const narrow = ring(200)
    const out = car({ x: R + 200, charge: 0.9, boost: 0.8 })
    const c = stepCar(out, DRIFT, narrow, DT)
    expect(c.charge ?? 0).toBe(0)
    expect(c.boost ?? 0).toBe(0)
  })

  it('chocar contra un muro pierde la carga y el turbo, y lo marca; rozarlo no', () => {
    const narrow = ring(100, 0)
    // Muro exterior a x = R + 50.
    const hit = stepCar(car({ x: R + 34, vx: 400, vy: 0, angle: 0, charge: 0.9, boost: 0.8 }), GO, narrow, DT)
    expect(hit.hit).toBeGreaterThan(0)
    expect(hit.charge ?? 0).toBe(0)
    expect(hit.boost ?? 0).toBe(0)
    const graze = stepCar(car({ x: R + 35.9, vx: 20, vy: 400, boost: 0.8 }), GO, narrow, DT)
    expect(graze.hit ?? 0).toBe(0)
    expect(graze.boost).toBeGreaterThan(0)
  })

  it('un golpe del rival también la pierde; un toque suave no', () => {
    const mine = car({ x: 0, y: 0, vx: 300, vy: 0, charge: 0.9, boost: 0.5 })
    const hard = bumpCar(mine, { x: 20, y: 0, vx: -100, vy: 0 })
    expect([hard.charge, hard.boost]).toEqual([0, 0])
    expect(hard.hit).toBeGreaterThan(0)
    const soft = bumpCar(mine, { x: 27, y: 0, vx: 290, vy: 0 })
    expect([soft.charge, soft.boost]).toEqual([0.9, 0.5])
    expect(soft.hit ?? 0).toBe(0)
  })
})

describe('velocidad máxima con y sin extras', () => {
  const top = (over: Partial<Car>, inp: CarInput = GO) => {
    let c = car({ vy: MAX_SPEED, ...over })
    for (let i = 0; i < 30; i++) c = stepCar(c, inp, t, DT)
    return speed(c)
  }

  it('sin extras, MAX_SPEED', () => {
    expect(top({})).toBeCloseTo(MAX_SPEED, 0)
  })

  it('con turbo, MAX_SPEED × 1,15, acelerando BOOST_ACCEL más', () => {
    expect(top({ boost: 1 })).toBeCloseTo(MAX_SPEED * BOOST_SPEED_FACTOR, 0)
    const slow = car({ vy: 300 })
    const plain = stepCar(slow, GO, t, DT)
    const boosted = stepCar({ ...slow, boost: 1 }, GO, t, DT)
    expect(speed(boosted) - speed(plain)).toBeCloseTo(BOOST_ACCEL * DT, 1)
  })

  it('al acabarse el turbo se vuelve a MAX_SPEED sin un frenazo de golpe', () => {
    let c = car({ vy: MAX_SPEED * BOOST_SPEED_FACTOR, boost: 0.5 })
    let worst = 0
    for (let i = 0; i < 60; i++) {
      const before = speed(c)
      c = stepCar(c, GO, t, DT)
      worst = Math.max(worst, before - speed(c))
    }
    expect(speed(c)).toBeCloseTo(MAX_SPEED, 0)
    expect(worst).toBeLessThan(12)
  })

  it('con rebufo, ×1,06 tras 0,4 s detrás; turbo y rebufo se suman', () => {
    const draft = { ...GO, draft: true }
    expect(top({ draft: DRAFT_HOLD_S }, draft)).toBeCloseTo(MAX_SPEED * DRAFT_SPEED_FACTOR, 0)
    expect(top({ draft: DRAFT_HOLD_S, boost: 1 }, draft)).toBeCloseTo(MAX_SPEED * DRAFT_SPEED_FACTOR * BOOST_SPEED_FACTOR, 0)
  })

  it('el rebufo tarda 0,4 s en entrar y se pierde al salir', () => {
    const draft = { ...GO, draft: true }
    let c = run(car({ vy: MAX_SPEED }), draft, 20)
    expect(c.slip ?? 0).toBe(0)
    expect(speed(c)).toBeCloseTo(MAX_SPEED, 0)
    c = run(c, draft, 10)
    expect(c.slip).toBe(1)
    expect(speed(c)).toBeGreaterThan(MAX_SPEED)
    c = run(c, GO, 30)
    expect(c.slip).toBe(0)
    expect(c.draft).toBe(0)
    expect(speed(c)).toBeCloseTo(MAX_SPEED, 0)
  })

  it('fuera de pista no hay extras', () => {
    const narrow = ring(200)
    const c = run(car({ x: R + 200, vy: 200, boost: 1, draft: 1, slip: 1 }), { ...GO, draft: true }, 20, narrow)
    expect(speed(c)).toBeLessThanOrEqual(OFF_MAX_SPEED + 1)
  })
})

describe('inDraft', () => {
  // El rival en el origen, hacia +x.
  const rival = { x: 0, y: 0, vx: 400, vy: 0 }
  const me = (dist: number, deg: number, v = 400) => {
    const a = (deg * Math.PI) / 180
    return { x: -Math.cos(a) * dist, y: Math.sin(a) * dist, vx: v, vy: 0 }
  }
  it('dentro: entre 40 y 190 u por detrás, a ±14°, ambos a más de 300 u/s', () => {
    for (const [d, deg] of [[41, 0], [189, 0], [100, 13], [100, -13]] as const) expect(inDraft(me(d, deg), rival)).toBe(true)
  })
  it('fuera del cono o de la distancia', () => {
    for (const [d, deg] of [[39, 0], [191, 0], [100, 15], [100, -15], [100, 180]] as const) expect(inDraft(me(d, deg), rival)).toBe(false)
  })
  it('a 300 u/s o menos (cualquiera de los dos), o cruzándose, no', () => {
    expect(inDraft(me(100, 0, 300), rival)).toBe(false)
    expect(inDraft(me(100, 0), { ...rival, vx: 299 })).toBe(false)
    expect(inDraft(me(100, 0, -400), rival)).toBe(false)
  })
})
