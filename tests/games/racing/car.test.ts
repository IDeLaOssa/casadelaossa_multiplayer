import { describe, expect, it } from 'vitest'
import { BUMP_MAX, MAX_SPEED, OFF_MAX_SPEED } from '../../../src/games/racing/config'
import { CAR_RADIUS, type Car, type CarInput, bumpCar, newCar, stepCar } from '../../../src/games/racing/car'
import { type Track, type TrackDef, type Vec, buildTrack } from '../../../src/games/racing/track'
import { TRACKS } from '../../../src/games/racing/tracks'

const DT = 1 / 60
const R = 3000

/** Circuito de pruebas: anillo ancho de radio 3000 con un obstáculo cuadrado sobre la pista, en (−3000, 0). */
function ring(base: TrackDef['base'] = 'asphalt', runoff = 300): Track {
  const center: Vec[] = []
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2
    center.push({ x: Math.cos(a) * R, y: Math.sin(a) * R })
  }
  const obstacles = [
    [
      { x: -R - 200, y: -200 },
      { x: -R + 200, y: -200 },
      { x: -R + 200, y: 200 },
      { x: -R - 200, y: 200 },
    ],
  ]
  return buildTrack({
    id: 'indianapolis',
    name: 'Prueba',
    tagline: '',
    center,
    width: 2000,
    runoff,
    base,
    obstacles,
    theme: 'oval',
    car: 'f1',
  })
}

const GO: CarInput = { throttle: 1, steer: 0, handbrake: false }
const speed = (c: Car) => Math.hypot(c.vx, c.vy)

function run(c: Car, inp: CarInput, t: Track, steps: number): Car {
  for (let i = 0; i < steps; i++) c = stepCar(c, inp, t, DT)
  return c
}

/** Ángulo entre la velocidad y el morro. */
function slip(c: Car): number {
  let d = Math.atan2(c.vy, c.vx) - c.angle
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return Math.abs(d)
}

function onTrack(base: TrackDef['base'], v = 400): { t: Track; c: Car } {
  const t = ring(base)
  // Sobre la línea central en el punto (R, 0), rumbo +y (tangente).
  return { t, c: { x: R, y: 0, vx: 0, vy: v, angle: Math.PI / 2, skid: 0 } }
}

describe('coche: velocidad y suelos', () => {
  it('acelerando en recta llega a MAX_SPEED y no la pasa', () => {
    // Recta: pista real, desde la parrilla (el óvalo tiene rectas largas).
    const tr = TRACKS.indianapolis
    let c = newCar(tr, 0)
    let max = 0
    for (let i = 0; i < 60 * 3; i++) {
      c = stepCar(c, GO, tr, DT)
      max = Math.max(max, speed(c))
    }
    expect(max).toBeLessThanOrEqual(MAX_SPEED + 1e-6)
    expect(max).toBeGreaterThan(MAX_SPEED * 0.97)
  })

  it('en hierba no pasa de OFF_MAX_SPEED', () => {
    const t = ring()
    // Fuera de pista (|d| > width/2) pero dentro del recinto: radio 3000 + 1100.
    let c: Car = { x: R + 1100, y: 0, vx: 0, vy: 0, angle: Math.PI / 2, skid: 0 }
    let max = 0
    for (let i = 0; i < 60 * 4; i++) {
      c = stepCar(c, GO, t, DT)
      max = Math.max(max, speed(c))
    }
    expect(max).toBeLessThanOrEqual(OFF_MAX_SPEED + 1)
    expect(max).toBeGreaterThan(OFF_MAX_SPEED * 0.8)
  })

  it('si entra en hierba a toda velocidad, frena hasta OFF_MAX_SPEED', () => {
    const t = ring()
    let c: Car = { x: R + 1050, y: 0, vx: 0, vy: 500, angle: Math.PI / 2, skid: 0 }
    c = run(c, { throttle: 0, steer: 0, handbrake: false }, t, 20)
    c = run(c, GO, t, 120)
    expect(speed(c)).toBeLessThanOrEqual(OFF_MAX_SPEED + 5)
  })
})

describe('coche: giro y marcha atrás', () => {
  it('parado y girando no rota', () => {
    const { t, c } = onTrack('asphalt', 0)
    const r = run(c, { throttle: 0, steer: 1, handbrake: false }, t, 60)
    expect(r.angle).toBeCloseTo(c.angle, 9)
  })

  it('marcha atrás con throttle −1 desde parado', () => {
    const { t, c } = onTrack('asphalt', 0)
    const r = run(c, { throttle: -1, steer: 0, handbrake: false }, t, 60)
    const back = (r.vx * Math.cos(r.angle) + r.vy * Math.sin(r.angle)) < -50
    expect(back).toBe(true)
    expect(r.x).toBeCloseTo(R, 0)
    expect(r.y).toBeLessThan(0)
  })

  it('frenando con throttle −1 mientras avanza reduce la velocidad', () => {
    const { t, c } = onTrack('asphalt', 400)
    const r = run(c, { throttle: -1, steer: 0, handbrake: false }, t, 20)
    expect(speed(r)).toBeLessThan(400)
  })
})

describe('coche: agarre', () => {
  it('girar fuerte a tope en asfalto desliza menos que en tierra, y en tierra menos que en hielo', () => {
    const slips = (['asphalt', 'dirt', 'ice'] as const).map((s) => {
      const { t, c } = onTrack(s, 400)
      const r = run(c, { throttle: 1, steer: 1, handbrake: false }, t, 60)
      return slip(r)
    })
    expect(slips[0]!).toBeLessThan(slips[1]!)
    expect(slips[1]!).toBeLessThan(slips[2]!)
  })

  it('con freno de mano y giro el coche derrapa (skid > 0,5) y gira más que sin él; al soltar recupera el agarre', () => {
    const { t, c } = onTrack('asphalt', 450)
    const sin = run(c, { throttle: 1, steer: 1, handbrake: false }, t, 40)
    const con = run(c, { throttle: 1, steer: 1, handbrake: true }, t, 40)
    expect(con.skid).toBeGreaterThan(0.5)
    expect(Math.abs(con.angle - c.angle)).toBeGreaterThan(Math.abs(sin.angle - c.angle))
    expect(slip(con)).toBeGreaterThan(slip(sin))
    // Suelta el freno y endereza: el deslizamiento vuelve a ser pequeño.
    const libre = run(con, { throttle: 1, steer: 0, handbrake: false }, t, 60)
    expect(slip(libre)).toBeLessThan(slip(con))
    expect(libre.skid).toBeLessThan(0.3)
  })
})

describe('coche: muros', () => {
  const free: CarInput = { throttle: 0, steer: 0, handbrake: false }
  /** Mayor pérdida de velocidad en un solo paso: el rozamiento (~1,5 u/s por paso) no llega ni de lejos. */
  const stepDrop = (before: Car, after: Car) => speed(before) - speed(after)

  for (const deg of [0, 30, 60]) {
    it(`contra el muro exterior a máxima velocidad con ${deg}° de incidencia: no lo atraviesa y pierde velocidad`, () => {
      const t = ring('asphalt', 20) // muro casi pegado al asfalto: no hay hierba que frene antes
      const inc = (deg * Math.PI) / 180
      // Desde radio 3900 (aún asfalto) yendo hacia fuera, desviado `inc` del radial.
      const ang = inc
      let c: Car = {
        x: 3900,
        y: 0,
        vx: Math.cos(ang) * MAX_SPEED,
        vy: Math.sin(ang) * MAX_SPEED,
        angle: ang,
        skid: 0,
      }
      let maxDrop = 0
      for (let i = 0; i < 180; i++) {
        const prev = c
        c = stepCar(c, free, t, DT)
        maxDrop = Math.max(maxDrop, stepDrop(prev, c))
        expect(Math.hypot(c.x, c.y)).toBeLessThan(R + 1020) // muro a 3000+1300, menos radio del coche y cuerda
      }
      // El choque en sí quita velocidad de golpe (no el rozamiento).
      expect(maxDrop).toBeGreaterThan(100)
    })
  }

  it('contra la esquina de un obstáculo a máxima velocidad: no lo atraviesa y pierde velocidad', () => {
    const t = ring()
    // Hacia la esquina (−2800, 200) desde la diagonal, sobre asfalto.
    const a = Math.atan2(-1, -1)
    let c: Car = {
      x: -2100,
      y: 900,
      vx: Math.cos(a) * MAX_SPEED,
      vy: Math.sin(a) * MAX_SPEED,
      angle: a,
      skid: 0,
    }
    let maxDrop = 0
    for (let i = 0; i < 200; i++) {
      const prev = c
      c = stepCar(c, free, t, DT)
      maxDrop = Math.max(maxDrop, stepDrop(prev, c))
      expect(Math.abs(c.x + R) < 200 && Math.abs(c.y) < 200).toBe(false)
    }
    expect(maxDrop).toBeGreaterThan(100)
  })

  it('contra el obstáculo de frente a máxima velocidad: no lo atraviesa y pierde velocidad', () => {
    const t = ring()
    let c: Car = { x: -2100, y: 0, vx: -MAX_SPEED, vy: 0, angle: Math.PI, skid: 0 }
    let maxDrop = 0
    for (let i = 0; i < 200; i++) {
      const prev = c
      c = stepCar(c, free, t, DT)
      maxDrop = Math.max(maxDrop, stepDrop(prev, c))
      expect(c.x).toBeGreaterThanOrEqual(-R + 200 + CAR_RADIUS - 1e-3)
    }
    expect(maxDrop).toBeGreaterThan(300)
  })

  it('1000 pasos empujando contra un muro: sigue dentro del recinto y puede salir dando marcha atrás', () => {
    const t = ring()
    let c: Car = { x: 4100, y: 0, vx: 0, vy: 0, angle: 0, skid: 0 }
    for (let i = 0; i < 1000; i++) {
      c = stepCar(c, { throttle: 1, steer: 0.3, handbrake: false }, t, DT)
      expect(Math.hypot(c.x, c.y)).toBeLessThan(R + 1300)
    }
    const before = { x: c.x, y: c.y }
    c = run(c, { throttle: -1, steer: 0, handbrake: false }, t, 120)
    expect(Math.hypot(c.x - before.x, c.y - before.y)).toBeGreaterThan(100)
    expect(Math.hypot(c.x, c.y)).toBeLessThan(R + 1300)
  })

  it('en las pistas reales tampoco se atraviesa el muro exterior (sin entrada, a máxima velocidad)', () => {
    for (const id of Object.keys(TRACKS) as (keyof typeof TRACKS)[]) {
      const t = TRACKS[id]
      const { x0, y0, x1, y1 } = t.bounds
      let c = newCar(t, 0)
      // Salir recto de la parrilla en rumbo fijo con el morro de la parrilla.
      for (let i = 0; i < 60 * 40; i++) {
        c = stepCar(c, GO, t, DT)
        expect(c.x).toBeGreaterThanOrEqual(x0)
        expect(c.x).toBeLessThanOrEqual(x1)
        expect(c.y).toBeGreaterThanOrEqual(y0)
        expect(c.y).toBeLessThanOrEqual(y1)
      }
    }
  })
})

describe('bumpCar', () => {
  const still = { vx: 0, vy: 0 }

  it('con el rival solapado al 90 % solo cambia mi velocidad en ≤ BUMP_MAX y me separa', () => {
    const mine: Car = { x: 0, y: 0, vx: 100, vy: 0, angle: 0, skid: 0 }
    const other = { x: 2 * CAR_RADIUS * 0.1, y: 0, ...still }
    const r = bumpCar(mine, other)
    expect(Math.hypot(r.vx - mine.vx, r.vy - mine.vy)).toBeLessThanOrEqual(BUMP_MAX + 1e-9)
    expect(Math.hypot(r.x - other.x, r.y - other.y)).toBeGreaterThan(Math.hypot(mine.x - other.x, mine.y - other.y))
    expect(r.angle).toBe(mine.angle)
  })

  it('un solapamiento total (mismo punto) tampoco me lanza más de BUMP_MAX', () => {
    const mine: Car = { x: 5, y: 5, vx: 0, vy: 0, angle: 1, skid: 0 }
    const r = bumpCar(mine, { x: 5, y: 5, vx: 600, vy: 0 })
    expect(Math.hypot(r.vx - mine.vx, r.vy - mine.vy)).toBeLessThanOrEqual(BUMP_MAX + 1e-9)
    expect(Math.hypot(r.x - mine.x, r.y - mine.y)).toBeLessThanOrEqual(10)
  })

  it('sin contacto no cambia nada', () => {
    const mine: Car = { x: 0, y: 0, vx: 100, vy: 3, angle: 0.4, skid: 0.2 }
    expect(bumpCar(mine, { x: 100, y: 0, vx: -50, vy: 0 })).toEqual(mine)
  })

  it('nunca me deja dentro de un muro', () => {
    const t = ring()
    // Pegado al muro exterior; el rival me empuja hacia él.
    const wallR = R + 1300
    for (let k = 0; k < 20; k++) {
      const a = k * 0.3
      const px = Math.cos(a)
      const py = Math.sin(a)
      const mine: Car = { x: px * (wallR - 16), y: py * (wallR - 16), vx: 0, vy: 0, angle: a, skid: 0 }
      const other = { x: px * (wallR - 16 - 3), y: py * (wallR - 16 - 3), vx: px * 600, vy: py * 600 }
      let c = bumpCar(mine, other)
      for (let i = 0; i < 10; i++) c = stepCar(c, { throttle: 0, steer: 0, handbrake: false }, t, DT)
      for (const [p, q] of t.walls) {
        const abx = q.x - p.x
        const aby = q.y - p.y
        const u = Math.max(0, Math.min(1, ((c.x - p.x) * abx + (c.y - p.y) * aby) / (abx * abx + aby * aby)))
        expect(Math.hypot(c.x - (p.x + abx * u), c.y - (p.y + aby * u))).toBeGreaterThanOrEqual(CAR_RADIUS - 1e-6)
      }
    }
  })
})

describe('stepCar', () => {
  it('es determinista', () => {
    const t = TRACKS.monaco
    const inp: CarInput = { throttle: 1, steer: 0.4, handbrake: true }
    const a = run(newCar(t, 1), inp, t, 300)
    const b = run(newCar(t, 1), inp, t, 300)
    expect(a).toEqual(b)
  })

  it('es pura: no modifica el coche de entrada', () => {
    const t = TRACKS.monaco
    const c = newCar(t, 0)
    const copy = { ...c }
    stepCar(c, GO, t, DT)
    expect(c).toEqual(copy)
  })
})
