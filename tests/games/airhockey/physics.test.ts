import { describe, expect, it } from 'vitest'
import {
  FRICTION_PER_S,
  GOAL_PAUSE_MS,
  GOAL_W,
  MALLET_MAX_SPEED,
  MALLET_R,
  PUCK_MAX_SPEED,
  PUCK_R,
  START_PAUSE_MS,
  TABLE_H,
  TABLE_W,
  WALL_E,
  WIN_GOALS,
} from '../../../src/games/airhockey/config'
import {
  clampToHalf,
  drift,
  initialWorld,
  step,
  type Side,
  type Vec,
  type World,
} from '../../../src/games/airhockey/physics'

const DT = 1 / 60
const GOAL_L = (TABLE_W - GOAL_W) / 2
const GOAL_R = GOAL_L + GOAL_W

/** Mundo sin pausa y con el disco donde se pida. */
function live(puck: Partial<World['puck']>, mallets?: Partial<Record<Side, Partial<World['puck']>>>): World {
  const w = initialWorld()
  w.pauseMs = 0
  Object.assign(w.puck, puck)
  if (mallets?.host) Object.assign(w.mallets.host, mallets.host)
  if (mallets?.guest) Object.assign(w.mallets.guest, mallets.guest)
  return w
}
const stay = (w: World): Record<Side, Vec> => ({
  host: { x: w.mallets.host.x, y: w.mallets.host.y },
  guest: { x: w.mallets.guest.x, y: w.mallets.guest.y },
})
/** Avanza hasta `ticks` ticks y se detiene en el primer gol. */
function run(w: World, ticks: number, targets?: Record<Side, Vec>) {
  let cur = w
  for (let i = 0; i < ticks; i++) {
    const r = step(cur, targets ?? stay(cur), DT)
    cur = r.world
    if (r.goal) return { world: cur, goal: r.goal }
  }
  return { world: cur, goal: null as Side | null }
}

describe('initialWorld', () => {
  it('disco quieto en el centro, mazos al fondo y pausa inicial', () => {
    const w = initialWorld()
    expect(w.puck).toEqual({ x: TABLE_W / 2, y: TABLE_H / 2, vx: 0, vy: 0 })
    expect(w.mallets.host.y).toBeCloseTo(TABLE_H * 0.85)
    expect(w.mallets.guest.y).toBeCloseTo(TABLE_H * 0.15)
    expect(w.pauseMs).toBe(START_PAUSE_MS)
    expect(w.over).toBeNull()
  })
})

describe('clampToHalf', () => {
  it('el anfitrión se queda en su mitad y a MALLET_R de las bandas', () => {
    const c = clampToHalf('host', { x: -50, y: 10 })
    expect(c.x).toBe(MALLET_R)
    expect(c.y).toBeGreaterThanOrEqual(TABLE_H / 2 + MALLET_R)
  })
  it('el invitado se queda en la suya', () => {
    const c = clampToHalf('guest', { x: 9999, y: 9999 })
    expect(c.x).toBe(TABLE_W - MALLET_R)
    expect(c.y).toBeLessThanOrEqual(TABLE_H / 2 - MALLET_R)
  })
})

describe('mazos', () => {
  it('no superan MALLET_MAX_SPEED', () => {
    const w = live({}, { host: { x: 100, y: 800 } })
    const { world } = step(w, { host: { x: 100 + 1000, y: 800 }, guest: stay(w).guest }, DT)
    expect(world.mallets.host.x - 100).toBeLessThanOrEqual(MALLET_MAX_SPEED / 60 + 1e-9)
    expect(Math.hypot(world.mallets.host.vx, world.mallets.host.vy)).toBeLessThanOrEqual(MALLET_MAX_SPEED + 1e-6)
  })
  it('un objetivo con NaN no rompe el mazo', () => {
    const w = live({})
    const { world } = step(w, { host: { x: NaN, y: NaN }, guest: stay(w).guest }, DT)
    expect(world.mallets.host).toEqual(w.mallets.host)
  })
})

describe('bandas', () => {
  it('rebota en la banda izquierda perdiendo energía', () => {
    const w = live({ x: PUCK_R + 3, y: 450, vx: -500, vy: 0 })
    const { world } = run(w, 2)
    expect(world.puck.vx).toBeGreaterThan(0)
    const expected = 500 * WALL_E * FRICTION_PER_S ** (2 * DT)
    expect(world.puck.vx).toBeGreaterThan(expected * 0.97)
    expect(world.puck.vx).toBeLessThanOrEqual(500 * WALL_E)
    expect(world.puck.x).toBeGreaterThanOrEqual(PUCK_R)
  })
  it('fuera del hueco rebota en el fondo y no hay gol', () => {
    const w = live({ x: 20, y: 40, vx: 0, vy: -800 })
    const { world, goal } = run(w, 30)
    expect(goal).toBeNull()
    expect(world.score).toEqual({ host: 0, guest: 0 })
    expect(world.puck.y).toBeGreaterThanOrEqual(PUCK_R)
  })
  it('un disco que va a un poste rebota y no se queda pegado', () => {
    // Apunta al poste izquierdo de la portería de arriba, un poco por fuera del hueco.
    const w = live({ x: GOAL_L + 4, y: 120, vx: 0, vy: -900 })
    const { world, goal } = run(w, 120)
    expect(goal).toBeNull()
    expect(Math.hypot(world.puck.vx, world.puck.vy)).toBeGreaterThan(1)
  })
})

describe('goles', () => {
  it('gol arriba: marca el anfitrión y el disco se coloca en la mitad del invitado', () => {
    const w = live({ x: TABLE_W / 2, y: 100, vx: 0, vy: -900 })
    const { world, goal } = run(w, 30)
    expect(goal).toBe('host')
    expect(world.score.host).toBe(1)
    expect(world.puck.y).toBeLessThan(TABLE_H / 2)
    expect(world.puck.vx).toBe(0)
    expect(world.puck.vy).toBe(0)
    expect(world.pauseMs).toBe(GOAL_PAUSE_MS)
  })
  it('gol abajo: marca el invitado y el disco queda en la mitad del anfitrión', () => {
    const w = live({ x: TABLE_W / 2, y: 800, vx: 0, vy: 900 }, { host: { x: 60, y: 700 } })
    const { world, goal } = run(w, 30)
    expect(goal).toBe('guest')
    expect(world.score.guest).toBe(1)
    expect(world.puck.y).toBeGreaterThan(TABLE_H / 2)
  })
  it('el 7.º gol pone over y después nada cambia', () => {
    const w = live({ x: TABLE_W / 2, y: 100, vx: 0, vy: -900 })
    w.score.host = WIN_GOALS - 1
    const { world, goal } = run(w, 30)
    expect(goal).toBe('host')
    expect(world.score.host).toBe(WIN_GOALS)
    expect(world.over).toBe('host')
    const after = step(world, { host: { x: 10, y: 800 }, guest: { x: 10, y: 100 } }, DT)
    expect(after.goal).toBeNull()
    expect(after.world).toEqual(world)
  })
  it('con pausa el disco no se mueve y la pausa baja', () => {
    const w = initialWorld()
    w.puck.vx = 300
    const { world } = step(w, stay(w), DT)
    expect(world.puck.x).toBe(w.puck.x)
    expect(world.pauseMs).toBeLessThan(w.pauseMs)
  })
  it('con pausa los mazos sí se mueven', () => {
    const w = initialWorld()
    const { world } = step(w, { host: { x: 100, y: w.mallets.host.y }, guest: stay(w).guest }, DT)
    expect(world.mallets.host.x).toBeLessThan(TABLE_W / 2)
  })
})

describe('mazo y disco', () => {
  it('a PUCK_MAX_SPEED el disco no atraviesa un mazo quieto', () => {
    const w = live({ x: 250, y: 705, vx: 0, vy: PUCK_MAX_SPEED }, { host: { x: 250, y: 765 } })
    const { world } = step(w, stay(w), DT)
    expect(world.puck.y).toBeLessThan(world.mallets.host.y)
    expect(world.puck.vy).toBeLessThan(0)
  })
  it('un mazo en movimiento lanza el disco en su dirección', () => {
    const w = live({ x: 250, y: 600, vx: 0, vy: 0 }, { host: { x: 250, y: 650 } })
    const { world } = run(w, 6, { host: { x: 250, y: 450 + MALLET_R }, guest: stay(w).guest })
    expect(world.puck.vy).toBeLessThan(0)
    expect(Math.hypot(world.puck.vx, world.puck.vy)).toBeLessThanOrEqual(PUCK_MAX_SPEED + 1e-6)
  })
  it('un mazo que aprieta el disco contra la banda no lo deja atravesarla ni dentro del mazo', () => {
    const w = live({ x: 60, y: 600, vx: 0, vy: 0 }, { host: { x: 110, y: 600 } })
    let cur = w
    for (let i = 0; i < 60; i++) {
      cur = step(cur, { host: { x: MALLET_R, y: 600 }, guest: stay(cur).guest }, DT).world
      expect(cur.puck.x).toBeGreaterThanOrEqual(PUCK_R - 1e-9)
      const d = Math.hypot(cur.puck.x - cur.mallets.host.x, cur.puck.y - cur.mallets.host.y)
      expect(d).toBeGreaterThanOrEqual(PUCK_R + MALLET_R - 1e-6)
    }
  })
  it('un mazo que aprieta el disco contra la esquina lo deja dentro de la mesa', () => {
    const w = live({ x: 40, y: 860, vx: 0, vy: 0 }, { host: { x: 120, y: 780 } })
    let cur = w
    for (let i = 0; i < 60; i++) {
      cur = step(cur, { host: { x: MALLET_R, y: TABLE_H - MALLET_R }, guest: stay(cur).guest }, DT).world
      expect(cur.puck.x).toBeGreaterThanOrEqual(PUCK_R - 1e-9)
      expect(cur.puck.y).toBeLessThanOrEqual(TABLE_H - PUCK_R + 1e-9)
      const d = Math.hypot(cur.puck.x - cur.mallets.host.x, cur.puck.y - cur.mallets.host.y)
      expect(d).toBeGreaterThanOrEqual(PUCK_R + MALLET_R - 1e-6)
    }
  })
})

describe('step', () => {
  it('no muta su entrada', () => {
    const w = live({ x: 100, y: 300, vx: 400, vy: -200 })
    const targets = { host: { x: 10, y: 800 }, guest: { x: 400, y: 100 } }
    const before = structuredClone(w)
    const tBefore = structuredClone(targets)
    step(w, targets, DT)
    expect(w).toEqual(before)
    expect(targets).toEqual(tBefore)
  })
})

// PRNG determinista (mulberry32).
function rng(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('robustez', () => {
  it('10 000 ticks con objetivos aleatorios: sin NaN, dentro de la mesa y con velocidades acotadas', () => {
    const rand = rng(20261217)
    let w = initialWorld()
    const targets: Record<Side, Vec> = { host: { ...w.mallets.host }, guest: { ...w.mallets.guest } }
    let goals = 0
    const finite = (b: { x: number; y: number; vx: number; vy: number }) =>
      [b.x, b.y, b.vx, b.vy].every(Number.isFinite)
    const pick = (side: Side): Vec => {
      const r = rand()
      if (r < 0.2) {
        // Esquinas y bordes de la mesa.
        return { x: rand() < 0.5 ? 0 : TABLE_W, y: rand() < 0.5 ? 0 : TABLE_H }
      }
      if (r < 0.5) return { x: w.puck.x, y: w.puck.y } // perseguir el disco
      if (r < 0.6) return { x: GOAL_L + rand() * GOAL_W, y: side === 'host' ? TABLE_H : 0 } // hacia la portería
      return { x: rand() * TABLE_W, y: rand() * TABLE_H }
    }
    for (let i = 0; i < 10_000; i++) {
      if (i % 7 === 0) targets.host = pick('host')
      if (i % 11 === 0) targets.guest = pick('guest')
      const wasLive = w.pauseMs === 0
      const r = step(w, targets, DT)
      w = r.world
      if (r.goal) goals++
      for (const b of [w.puck, w.mallets.host, w.mallets.guest]) expect(finite(b)).toBe(true)
      // Disco: en la mesa; solo puede pasar de las bandas de fondo por el hueco.
      expect(w.puck.x).toBeGreaterThanOrEqual(PUCK_R - 1e-6)
      expect(w.puck.x).toBeLessThanOrEqual(TABLE_W - PUCK_R + 1e-6)
      if (w.puck.y < PUCK_R - 1e-6 || w.puck.y > TABLE_H - PUCK_R + 1e-6) {
        expect(w.puck.x).toBeGreaterThanOrEqual(GOAL_L - 1e-6)
        expect(w.puck.x).toBeLessThanOrEqual(GOAL_R + 1e-6)
        expect(w.puck.y).toBeGreaterThanOrEqual(-PUCK_R - 1e-6)
        expect(w.puck.y).toBeLessThanOrEqual(TABLE_H + PUCK_R + 1e-6)
      }
      // Mazos: en su mitad.
      for (const side of ['host', 'guest'] as const) {
        const m = w.mallets[side]
        const c = clampToHalf(side, m)
        expect(m.x).toBeCloseTo(c.x, 6)
        expect(m.y).toBeCloseTo(c.y, 6)
        expect(Math.hypot(m.vx, m.vy)).toBeLessThanOrEqual(MALLET_MAX_SPEED + 1e-6)
        if (wasLive) {
          const d = Math.hypot(w.puck.x - m.x, w.puck.y - m.y)
          expect(d).toBeGreaterThanOrEqual(PUCK_R + MALLET_R - 1e-6)
        }
      }
      expect(Math.hypot(w.puck.vx, w.puck.vy)).toBeLessThanOrEqual(PUCK_MAX_SPEED + 1e-6)
      if (w.over) {
        w = initialWorld()
      }
    }
    // La simulación se ha movido de verdad: hubo goles.
    expect(goals).toBeGreaterThan(0)
  })
})

describe('drift', () => {
  it('sin bandas cerca, avanza con fricción como step sin mazos en el camino', () => {
    const w = live({ x: 250, y: 450, vx: 300, vy: -200 }, { host: { x: 60, y: 850 }, guest: { x: 60, y: 50 } })
    const viaStep = run(w, 6).world.puck
    const p = drift({ x: 250, y: 450, vx: 300, vy: -200 }, 6 * DT)
    expect(p.x).toBeCloseTo(viaStep.x, 6)
    expect(p.y).toBeCloseTo(viaStep.y, 6)
    expect(p.vx).toBeCloseTo(viaStep.vx, 6)
    expect(p.vy).toBeCloseTo(viaStep.vy, 6)
  })

  it('rebota en las bandas y no mira los mazos', () => {
    const p = drift({ x: TABLE_W - PUCK_R - 2, y: 450, vx: 600, vy: 0 }, 0.1)
    expect(p.vx).toBeLessThan(0)
    expect(p.x).toBeLessThanOrEqual(TABLE_W - PUCK_R)
  })

  it('no sale de la boca de la portería: el gol lo decide quien simula', () => {
    const p = drift({ x: TABLE_W / 2, y: 30, vx: 0, vy: -1000 }, 0.5)
    expect(p.y).toBeGreaterThanOrEqual(-PUCK_R)
  })

  it('no modifica el disco que recibe', () => {
    const b = { x: 250, y: 450, vx: 300, vy: 0 }
    drift(b, 0.2)
    expect(b).toEqual({ x: 250, y: 450, vx: 300, vy: 0 })
  })
})
