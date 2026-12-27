import { describe, expect, it } from 'vitest'
import {
  AIM_TOUCH_MAX_DEG,
  BALL_R,
  CURVE_ACCEL,
  FIELD_H,
  FIELD_W,
  GOAL_W,
  KEEPER_R,
  PLAYER_R,
  PLAYER_SPEED,
  SPIN_HALF_LIFE_MS,
  TICK_HZ,
} from '../../../src/games/futsal/config'
import { createInputReader } from '../../../src/games/futsal/input'
import { drift, initialWorld, shotDir, step, type PlayerInput, type Side, type World } from '../../../src/games/futsal/physics'
import type { InputSource } from '../../../src/core/contracts'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }
const SIDES: Side[] = ['host', 'guest']
const spinOf = (b: { spin?: number }) => b.spin ?? 0

describe('balón con efecto', () => {
  it('constantes del encargo', () => {
    expect([AIM_TOUCH_MAX_DEG, CURVE_ACCEL, SPIN_HALF_LIFE_MS]).toEqual([35, 420, 350])
  })

  it('sin efecto (o efecto 0) drift da exactamente lo de antes', () => {
    const before = [
      { x: 503.9756566947953, y: 70.20730022722164, vx: 108.81882041201554, vy: 228.51952286523223 },
      { x: 270.61464864523606, y: 626.9498246648963, vx: 477.29707730091957, vy: 212.1320343559641 },
    ]
    for (const extra of [{}, { spin: 0 }]) {
      const a = drift({ x: 300, y: 500, vx: 250, vy: -700, ...extra }, 1.2, [{ x: 320, y: 200, r: 22 }])
      const b = drift({ x: 40, y: 500, vx: -900, vy: 300, ...extra }, 0.5)
      for (const [i, r] of [a, b].entries()) {
        expect({ x: r.x, y: r.y, vx: r.vx, vy: r.vy }).toEqual(before[i])
        expect(spinOf(r)).toBe(0)
      }
    }
  })

  it('curva hacia el lado del signo, perpendicular a la velocidad', () => {
    const base = { x: 100, y: 500, vx: 500, vy: 0 }
    expect(drift({ ...base, spin: 1 }, 0.3).y).toBeGreaterThan(505)
    expect(drift({ ...base, spin: -1 }, 0.3).y).toBeLessThan(495)
    const up = { x: 300, y: 800, vx: 0, vy: -600 }
    expect(drift({ ...up, spin: 1 }, 0.3).x).toBeGreaterThan(305)
    expect(drift({ ...up, spin: -1 }, 0.3).x).toBeLessThan(295)
    // Un solo tick: la aceleración lateral es CURVE_ACCEL × spin.
    expect(drift({ ...base, spin: 0.5 }, DT).vy).toBeCloseTo(CURVE_ACCEL * 0.5 * DT, 0)
  })

  it('el efecto decae con vida media de 350 ms y acaba en nada', () => {
    const b = { x: 100, y: 500, vx: 100, vy: 0, spin: 1 }
    expect(drift(b, 0.35).spin).toBeCloseTo(0.5, 2)
    expect(spinOf(drift(b, 4))).toBe(0)
  })

  it('se anula al rebotar en banda, poste o portero', () => {
    expect(spinOf(drift({ x: FIELD_W - BALL_R - 5, y: 500, vx: 600, vy: 0, spin: 1 }, 0.05))).toBe(0)
    const post = (FIELD_W - GOAL_W) / 2
    expect(spinOf(drift({ x: post, y: 25, vx: 0, vy: -600, spin: 1 }, 0.05))).toBe(0)
    expect(spinOf(drift({ x: 300, y: 500, vx: 0, vy: -600, spin: 1 }, 0.1, [{ x: 300, y: 460, r: KEEPER_R }]))).toBe(0)
  })

  /** Mundo con `side` llevando el balón en el centro, cargando y a punto de soltar. */
  function shooting(side: Side, vx: number, vy = 0): World {
    const w = initialWorld()
    w.pauseMs = 0
    const fy = side === 'host' ? -1 : 1
    w.players[side] = { ...w.players[side], x: 300, y: 500, fx: 0, fy, vx, vy, charging: true, charge: 0.5 }
    w.players[side === 'host' ? 'guest' : 'host'] = { ...w.players[side === 'host' ? 'guest' : 'host'], x: PLAYER_R, y: PLAYER_R }
    w.owner = side
    return w
  }
  const shoot = (w: World, extra: Partial<PlayerInput> = {}) => {
    const input = { ...idle, ...extra }
    return step(w, { host: input, guest: input }, DT).world
  }

  it.each(SIDES)('%s: moverse de lado al soltar da efecto hacia ese lado', (side) => {
    const fy = side === 'host' ? -1 : 1
    for (const vx of [200, -200]) {
      const w = shoot(shooting(side, vx))
      expect(w.owner).toBeNull()
      expect(Math.abs(w.ball.spin!)).toBeCloseTo(200 / PLAYER_SPEED, 1)
      // El balón curva hacia donde se movía el jugador.
      const later = drift(w.ball, 0.2)
      const straight = drift({ ...w.ball, spin: 0 }, 0.2)
      expect(Math.sign(later.x - straight.x)).toBe(Math.sign(vx))
      expect(Math.sign(w.ball.spin!)).toBe(Math.sign(-fy * vx))
    }
  })

  it('recto no hay efecto, y a toda velocidad de lado se acota a 1', () => {
    expect(spinOf(shoot(shooting('host', 0, -240)).ball)).toBe(0)
    // Sale con ±1 y ya ha gastado un tick.
    const oneTick = 0.5 ** ((DT * 1000) / SPIN_HALF_LIFE_MS)
    expect(shoot(shooting('host', 900)).ball.spin).toBeCloseTo(oneTick, 9)
    expect(shoot(shooting('host', -900)).ball.spin).toBeCloseTo(-oneTick, 9)
  })

  it('al tocarlo un jugador el efecto se anula', () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.ball = { x: w.players.host.x, y: w.players.host.y - PLAYER_R, vx: 0, vy: 50, spin: 0.8 }
    const n = step(w, { host: idle, guest: idle }, DT).world
    expect(n.owner).toBe('host')
    expect(spinOf(n.ball)).toBe(0)
  })

  it('el balón suelto de step curva igual que drift', () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.ball = { x: 300, y: 500, vx: 400, vy: 0, spin: 1 }
    const n = step(w, { host: idle, guest: idle }, DT).world
    expect(n.ball.vy).toBeGreaterThan(0)
    expect(n.ball.spin).toBeLessThan(1)
  })

  it('el balón nunca sale del campo por el efecto', () => {
    let b = { x: 300, y: 500, vx: 1100, vy: 0, spin: 1 }
    for (let i = 0; i < 120; i++) {
      b = drift(b, DT) as typeof b
      expect(b.x >= BALL_R && b.x <= FIELD_W - BALL_R && b.y >= -BALL_R && b.y <= FIELD_H + BALL_R).toBe(true)
    }
  })
})

describe('apuntado táctil', () => {
  const player = (side: Side) => ({ x: 300, y: 500, fx: 0, fy: side === 'host' ? -1 : 1 })
  /** Giro (°) entre el encare y la dirección de tiro. */
  const off = (p: { fx: number; fy: number }, d: { x: number; y: number }) =>
    (Math.atan2(p.fx * d.y - p.fy * d.x, p.fx * d.x + p.fy * d.y) * 180) / Math.PI
  const src: InputSource = { get: () => 0, destroy() {} }

  it.each(SIDES)('%s: el arrastre en pantalla gira el tiro hacia ese lado, hasta ±35°', (side) => {
    const p = player(side)
    const rad = Math.PI / 180
    for (const [deg, want] of [[0, 0], [20, 20], [-20, -20], [80, 35], [-80, -35], [150, 35]]) {
      // Pantalla: se ataca hacia la derecha; ángulo positivo = hacia abajo.
      const screen = { x: Math.cos(deg! * rad), y: Math.sin(deg! * rad) }
      const input = createInputReader(src, side, () => screen)()
      expect(off(p, shotDir(p, null, input.aimDir))).toBeCloseTo(want!, 6)
    }
  })

  it('manda sobre el ratón; sin arrastre chuta recto', () => {
    const p = player('host')
    expect(off(p, shotDir(p, { x: 500, y: 300 }, { x: 0, y: -1 }))).toBeCloseTo(0, 6)
    expect(createInputReader(src, 'host')().aimDir ?? null).toBeNull()
    expect(shotDir(p, null, null)).toEqual({ x: 0, y: -1 })
  })

  it('el ratón sigue en 20°', () => {
    const p = player('host')
    expect(off(p, shotDir(p, { x: 500, y: 300 }))).toBeCloseTo(20, 6)
  })

  it.each(SIDES)('%s: el chute sale hacia donde se arrastró', (side) => {
    const w = initialWorld()
    w.pauseMs = 0
    const p = player(side)
    w.players[side] = { ...w.players[side], ...p, charging: true, charge: 1 }
    w.owner = side
    // Arrastre hacia abajo en pantalla (y algo hacia delante).
    const input = createInputReader(src, side, () => ({ x: 0.6, y: 0.8 }))()
    const n = step(w, { host: input, guest: input }, DT).world
    expect(n.owner).toBeNull()
    // Abajo en pantalla es +x del mundo para el anfitrión y −x para el invitado.
    expect(Math.sign(n.ball.vx)).toBe(side === 'host' ? 1 : -1)
    expect(Math.abs(off(p, { x: n.ball.vx, y: n.ball.vy }))).toBeCloseTo(35, 3)
  })
})
