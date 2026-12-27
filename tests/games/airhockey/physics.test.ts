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
  RALLY_HITS_PER_LEVEL,
  WIN_GOALS,
  puckMaxSpeed,
  rallyLevel,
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
function liveBase(puck: Partial<World['puck']>, mallets?: Partial<Record<Side, Partial<World['puck']>>>): World {
  const w = initialWorld()
  w.pauseMs = 0
  Object.assign(w.puck, puck)
  if (mallets?.host) Object.assign(w.mallets.host, mallets.host)
  if (mallets?.guest) Object.assign(w.mallets.guest, mallets.guest)
  return w
}
const live = liveBase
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

/** Niveles del peloteo y el contador con el que se entra en cada uno. */
const LEVELS = [0, 1, 2, 3, 4]
const atLevel = (w: World, level: number) => ({ ...w, rally: level * RALLY_HITS_PER_LEVEL })

describe('robustez', () => {
  it.each(LEVELS)('10 000 ticks con objetivos aleatorios desde el nivel %i: sin NaN, dentro de la mesa y con velocidades acotadas', (level) => {
    const rand = rng(20261217)
    let w = atLevel(initialWorld(), level)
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
      // El tope sube con el peloteo (un 8 % por nivel).
      expect(Math.hypot(w.puck.vx, w.puck.vy)).toBeLessThanOrEqual(puckMaxSpeed(rallyLevel(w.rally)) + 1e-6)
      if (w.over) {
        w = initialWorld()
      }
      // El contador no baja del nivel que se prueba (un gol lo pone a 0).
      if (r.goal) w = atLevel(w, level)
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

/**
 * Comprobación de «atravesar»: tras cada paso, la posición del disco relativa al mazo
 * (r1) no puede quedar al lado contrario de la que tenía antes del paso (r0) si
 * estaban cerca (r0·r1 < 0 con |r0| < SUM_R + 30), y la distancia disco–mazo nunca
 * baja de SUM_R − 1 (con el disco suelto o contra una banda).
 */
const SUM_R = PUCK_R + MALLET_R
function throughViolations(w0: World, targets: (i: number, w: World) => Record<Side, Vec>, ticks: number): string[] {
  const out: string[] = []
  let w = w0
  for (let i = 0; i < ticks; i++) {
    const before = w
    const r = step(w, targets(i, w), DT)
    if (r.goal) break
    w = r.world
    if (before.pauseMs > 0) continue
    for (const side of ['host', 'guest'] as const) {
      const m0 = before.mallets[side]
      const m1 = w.mallets[side]
      const r0 = { x: before.puck.x - m0.x, y: before.puck.y - m0.y }
      const r1 = { x: w.puck.x - m1.x, y: w.puck.y - m1.y }
      const d1 = Math.hypot(r1.x, r1.y)
      if (d1 < SUM_R - 1) out.push(`tick ${i} ${side}: distancia ${d1.toFixed(1)}`)
      // (Un estado de partida con el disco ya dentro del mazo no tiene «lado» del que cruzar.)
      if (Math.hypot(r0.x, r0.y) >= SUM_R - 1 && Math.hypot(r0.x, r0.y) < SUM_R + 30 && r0.x * r1.x + r0.y * r1.y < 0)
        out.push(`tick ${i} ${side}: el disco pasa al otro lado (${r0.x.toFixed(1)},${r0.y.toFixed(1)}) → (${r1.x.toFixed(1)},${r1.y.toFixed(1)})`)
    }
  }
  return out
}
const hostTo = (t: Vec) => (_i: number, w: World): Record<Side, Vec> => ({ host: t, guest: { x: w.mallets.guest.x, y: w.mallets.guest.y } })
const ANGLES = Array.from({ length: 24 }, (_, k) => k * 15)
const C = { x: 250, y: 700 }
const dirOf = (deg: number) => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) })

describe.each(LEVELS)('el disco nunca atraviesa un mazo (sin red), nivel %i', (level) => {
  const MAX = puckMaxSpeed(level)
  const live = (puck: Partial<World['puck']>, mallets?: Parameters<typeof liveBase>[1]) => atLevel(liveBase(puck, mallets), level)
  it.each(ANGLES)('mazo a MALLET_MAX_SPEED contra el disco parado, desde %i°', (deg) => {
    const u = dirOf(deg)
    const w = live({ x: C.x, y: C.y, vx: 0, vy: 0 }, { host: { x: C.x - u.x * 150, y: C.y - u.y * 150 } })
    expect(throughViolations(w, hostTo({ x: C.x + u.x * 600, y: C.y + u.y * 600 }), 40)).toEqual([])
  })
  it.each(ANGLES)('mazo a MALLET_MAX_SPEED contra el disco a MAX de frente, desde %i°', (deg) => {
    const u = dirOf(deg)
    const w = live(
      { x: C.x + u.x * 60, y: C.y + u.y * 60, vx: -u.x * MAX, vy: -u.y * MAX },
      { host: { x: C.x - u.x * 100, y: C.y - u.y * 100 } },
    )
    expect(throughViolations(w, hostTo({ x: C.x + u.x * 600, y: C.y + u.y * 600 }), 40)).toEqual([])
  })
  it.each(ANGLES)('disco a MAX contra un mazo quieto, desde %i°', (deg) => {
    const u = dirOf(deg)
    const w = live({ x: C.x - u.x * 150, y: C.y - u.y * 150, vx: u.x * MAX, vy: u.y * MAX }, { host: { ...C } })
    expect(throughViolations(w, hostTo(C), 30)).toEqual([])
  })
  it.each(ANGLES)('mazo que persigue al disco en su misma dirección, %i°', (deg) => {
    const u = dirOf(deg)
    const w = live({ x: C.x, y: C.y, vx: u.x * 600, vy: u.y * 600 }, { host: { x: C.x - u.x * 60, y: C.y - u.y * 60 } })
    expect(throughViolations(w, hostTo({ x: C.x + u.x * 600, y: C.y + u.y * 600 }), 40)).toEqual([])
  })
  it.each(ANGLES)('mazo que «se teletransporta» (objetivo a 2000 u en un tick, al otro lado del disco), %i°', (deg) => {
    const u = dirOf(deg)
    const w = live({ x: C.x, y: C.y, vx: 0, vy: 0 }, { host: { x: C.x - u.x * 60, y: C.y - u.y * 60 } })
    const far = (i: number, cur: World) =>
      hostTo(i % 10 < 5 ? { x: C.x + u.x * 2000, y: C.y + u.y * 2000 } : { x: C.x - u.x * 2000, y: C.y - u.y * 2000 })(i, cur)
    expect(throughViolations(w, far, 40)).toEqual([])
  })

  const POST_L = (TABLE_W - GOAL_W) / 2
  it.each([
    ['banda izquierda', { x: 40, y: 700 }, { x: 150, y: 700 }, { x: -100, y: 700 }],
    ['banda derecha', { x: TABLE_W - 40, y: 690 }, { x: TABLE_W - 150, y: 700 }, { x: TABLE_W + 100, y: 700 }],
    ['fondo junto a la esquina', { x: 30, y: TABLE_H - 40 }, { x: 60, y: TABLE_H - 150 }, { x: 60, y: TABLE_H + 100 }],
    ['fondo', { x: 120, y: TABLE_H - 40 }, { x: 125, y: TABLE_H - 150 }, { x: 125, y: TABLE_H + 100 }],
    ['esquina', { x: 40, y: TABLE_H - 40 }, { x: 140, y: TABLE_H - 140 }, { x: -100, y: TABLE_H + 100 }],
    ['esquina derecha', { x: TABLE_W - 30, y: TABLE_H - 40 }, { x: TABLE_W - 140, y: TABLE_H - 140 }, { x: TABLE_W + 100, y: TABLE_H + 100 }],
    ['poste de la portería', { x: POST_L - 20, y: TABLE_H - 30 }, { x: POST_L - 10, y: TABLE_H - 150 }, { x: POST_L - 10, y: TABLE_H + 100 }],
    ['poste por dentro', { x: POST_L + 5, y: TABLE_H - 30 }, { x: POST_L + 40, y: TABLE_H - 150 }, { x: POST_L - 40, y: TABLE_H + 100 }],
  ] as const)('el mazo aplasta el disco contra %s y no lo deja al otro lado', (_n, puck, mallet, target) => {
    for (const off of [-30, -20, -10, 0, 10, 20, 30]) {
      const along = puck.x <= 40 || puck.x >= TABLE_W - 40
      const p = along && puck.y < TABLE_H - 50 ? { x: puck.x, y: puck.y + off } : { x: puck.x + off, y: puck.y }
      const w = live({ ...p, vx: 0, vy: 0 }, { host: mallet })
      expect(throughViolations(w, hostTo(target), 60), `desplazamiento ${off}`).toEqual([])
    }
  })

  it('fuzz: 400 partidas de 300 ticks con empujones contra las bandas, sin cruces', () => {
    const rand = rng(424242)
    const bad: string[] = []
    for (let g = 0; g < 400 && bad.length === 0; g++) {
      const a = rand() * 2 * Math.PI
      const s = rand() * MAX
      const w = live({ x: 30 + rand() * 440, y: 470 + rand() * 400, vx: Math.cos(a) * s, vy: Math.sin(a) * s })
      let tgt: Vec = { x: rand() * TABLE_W, y: TABLE_H / 2 + (rand() * TABLE_H) / 2 }
      const pick = (_i: number, cur: World): Record<Side, Vec> => {
        if (rand() < 0.1)
          tgt = rand() < 0.3 ? { x: rand() < 0.5 ? -500 : 1000, y: rand() * 2000 - 500 } : { x: rand() * TABLE_W, y: TABLE_H / 2 + (rand() * TABLE_H) / 2 }
        if (rand() < 0.3) {
          // Empuja el disco por detrás, hacia la banda que tenga delante.
          const p = cur.puck
          const m = cur.mallets.host
          tgt = { x: p.x + (p.x - m.x) * 3, y: p.y + (p.y - m.y) * 3 }
        }
        return { host: tgt, guest: { x: 250, y: 100 } }
      }
      bad.push(...throughViolations(w, pick, 300).map((v) => `partida ${g}: ${v}`))
    }
    expect(bad).toEqual([])
  })
})
