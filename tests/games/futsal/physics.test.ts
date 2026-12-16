import { describe, expect, it } from 'vitest'
import {
  BALL_MAX_SPEED,
  BALL_R,
  FIELD_H,
  FIELD_W,
  GOAL_PAUSE_MS,
  PLAYER_R,
  PLAYER_SPEED,
  TICK_HZ,
} from '../../../src/games/futsal/config'
import {
  type PlayerInput,
  type Side,
  type World,
  drift,
  initialWorld,
  step,
} from '../../../src/games/futsal/physics'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0 }
const idles = { host: idle, guest: idle }

/** Mundo en juego (sin pausa), jugadores apartados en las esquinas. */
function live(): World {
  const w = initialWorld()
  w.pauseMs = 0
  w.players.host.x = PLAYER_R
  w.players.host.y = FIELD_H - PLAYER_R
  w.players.guest.x = FIELD_W - PLAYER_R
  w.players.guest.y = PLAYER_R
  return w
}

function run(w: World, ticks: number, inputs = idles) {
  let goal: Side | null = null
  for (let i = 0; i < ticks && !goal && !w.over; i++) {
    const r = step(w, inputs, DT)
    w = r.world
    goal = r.goal
  }
  return { w, goal }
}

describe('initialWorld', () => {
  it('cada jugador en su mitad mirando a la portería rival; balón al centro sin dueño', () => {
    const w = initialWorld()
    expect(w.players.host.y).toBeGreaterThan(FIELD_H / 2)
    expect(w.players.host.fy).toBe(-1)
    expect(w.players.guest.y).toBeLessThan(FIELD_H / 2)
    expect(w.players.guest.fy).toBe(1)
    expect(w.ball).toMatchObject({ x: FIELD_W / 2, y: FIELD_H / 2, vx: 0, vy: 0 })
    expect(w.owner).toBeNull()
    expect(w.clockMs).toBe(180_000)
  })
})

describe('movimiento', () => {
  it('alcanza PLAYER_SPEED y no sale del campo', () => {
    let w = live()
    w.players.host.x = 100
    w.players.host.y = 700
    const input = { ...idle, mx: 1 }
    let maxV = 0
    for (let i = 0; i < 300; i++) {
      w = step(w, { host: input, guest: idle }, DT).world
      maxV = Math.max(maxV, w.players.host.vx)
    }
    expect(maxV).toBeCloseTo(PLAYER_SPEED, 5)
    expect(w.players.host.x).toBe(FIELD_W - PLAYER_R)
  })

  it('los jugadores se empujan y quedan separados', () => {
    let w = live()
    w.players.host.x = 300
    w.players.host.y = 500
    w.players.guest.x = 310
    w.players.guest.y = 500
    w = step(w, idles, DT).world
    const d = Math.hypot(w.players.host.x - w.players.guest.x, w.players.host.y - w.players.guest.y)
    expect(d).toBeGreaterThanOrEqual(2 * PLAYER_R - 1e-9)
  })
})

describe('balón suelto', () => {
  it('a 1200 u/s contra la banda rebota y no la atraviesa', () => {
    const w = live()
    w.ball = { x: 500, y: 500, vx: BALL_MAX_SPEED, vy: 0 }
    let cur = w
    let minVx = Infinity
    for (let i = 0; i < 30; i++) {
      cur = step(cur, idles, DT).world
      expect(cur.ball.x).toBeLessThanOrEqual(FIELD_W - BALL_R + 1e-9)
      minVx = Math.min(minVx, cur.ball.vx)
    }
    expect(minVx).toBeLessThan(0)
  })

  it('a 1200 u/s hacia la boca con el portero apartado es gol del atacante', () => {
    const w = live()
    w.keepers.host.x = 50
    w.ball = { x: 300, y: 850, vx: 0, vy: BALL_MAX_SPEED }
    const r = run(w, 60)
    expect(r.goal).toBe('guest')
    expect(r.w.score).toEqual({ host: 0, guest: 1 })
    expect(r.w.pauseMs).toBe(GOAL_PAUSE_MS)
    expect(r.w.kickoff).toBe('host')
    expect(r.w.ball).toMatchObject({ x: FIELD_W / 2, y: FIELD_H / 2 })
  })

  it('el portero bloquea y devuelve el balón alejándose de su portería', () => {
    const w = live()
    w.ball = { x: 300, y: 850, vx: 0, vy: BALL_MAX_SPEED }
    const r = run(w, 60)
    expect(r.goal).toBeNull()
    expect(r.w.score).toEqual({ host: 0, guest: 0 })
    expect(r.w.ball.vy).toBeLessThanOrEqual(-350)
  })

  it('rozando fuera del poste no es gol', () => {
    const w = live()
    w.ball = { x: 205, y: 850, vx: 0, vy: BALL_MAX_SPEED } // poste en x = 210
    const r = run(w, 60)
    expect(r.goal).toBeNull()
    expect(r.w.ball.y).toBeLessThanOrEqual(FIELD_H)
  })

  it('drift: bola rápida a una esquina no atraviesa las paredes', () => {
    let b = { x: 560, y: 960, vx: 850, vy: 850 }
    for (let i = 0; i < 20; i++) {
      b = drift(b, DT)
      expect(b.x).toBeLessThanOrEqual(FIELD_W - BALL_R + 1e-9)
      expect(b.y).toBeLessThanOrEqual(FIELD_H - BALL_R + 1e-9)
    }
  })
})

describe('posesión', () => {
  it('tocar el balón suelto da la posesión y el balón queda delante', () => {
    const w = live()
    w.players.host.x = 300
    w.players.host.y = 600
    w.ball = { x: 300, y: 575, vx: 0, vy: 0 }
    const r = step(w, idles, DT)
    expect(r.world.owner).toBe('host')
    const { players, ball } = r.world
    expect(ball.x).toBeCloseTo(players.host.x + players.host.fx * (PLAYER_R + BALL_R + 2))
    expect(ball.y).toBeCloseTo(players.host.y + players.host.fy * (PLAYER_R + BALL_R + 2))
  })

  it('con noTouch no se toma el balón', () => {
    const w = live()
    w.players.host.x = 300
    w.players.host.y = 600
    w.ball = { x: 300, y: 590, vx: 0, vy: 0 }
    w.noTouch.host = 500
    expect(step(w, idles, DT).world.owner).toBeNull()
  })

  it('si lo tocan los dos a la vez, gana el más cercano', () => {
    const w = live()
    w.players.host.x = 300
    w.players.host.y = 520
    w.players.guest.x = 300
    w.players.guest.y = 480
    w.ball = { x: 300, y: 495, vx: 0, vy: 0 } // a 15 del invitado, a 25 del anfitrión
    expect(step(w, idles, DT).world.owner).toBe('guest')
  })
})

describe('step', () => {
  it('no muta la entrada', () => {
    const w = live()
    w.ball = { x: 300, y: 500, vx: 300, vy: 100 }
    const snap = JSON.stringify(w)
    step(w, { host: { ...idle, mx: 1 }, guest: idle }, DT)
    expect(JSON.stringify(w)).toBe(snap)
  })

  it('es determinista', () => {
    const w = live()
    w.ball = { x: 300, y: 500, vx: 300, vy: 100 }
    const inp = { host: { ...idle, mx: 1, my: -1 }, guest: { ...idle, my: 1 } }
    expect(run(w, 100, inp).w).toEqual(run(w, 100, inp).w)
  })

  it('el reloj no baja en pausa y baja fuera de ella', () => {
    let w = initialWorld()
    const c0 = w.clockMs
    w = step(w, idles, DT).world
    expect(w.pauseMs).toBeGreaterThan(0)
    expect(w.clockMs).toBe(c0)
    w.pauseMs = 0
    w = step(w, idles, DT).world
    expect(w.clockMs).toBeCloseTo(c0 - 1000 * DT)
  })
})

describe('final', () => {
  it('reloj a 0 con 1-0 gana el que va por delante', () => {
    const w = live()
    w.score = { host: 1, guest: 0 }
    w.clockMs = 5
    const r = step(w, idles, DT).world
    expect(r.over).toBe('host')
  })

  it('reloj a 0 con 1-1 pasa a gol de oro y el siguiente gol termina', () => {
    const w = live()
    w.score = { host: 1, guest: 1 }
    w.clockMs = 5
    let cur = step(w, idles, DT).world
    expect(cur.golden).toBe(true)
    expect(cur.over).toBeNull()
    cur = run(cur, 30).w
    expect(cur.over).toBeNull()
    cur.keepers.guest.x = 50
    cur.ball = { x: 300, y: 150, vx: 0, vy: -BALL_MAX_SPEED }
    const r = run(cur, 60)
    expect(r.goal).toBe('host')
    expect(r.w.over).toBe('host')
    expect(r.w.score).toEqual({ host: 2, guest: 1 })
  })

  it('con 0-0 al acabar tampoco termina: gol de oro', () => {
    const w = live()
    w.clockMs = 5
    const r = step(w, idles, DT).world
    expect(r.golden).toBe(true)
    expect(r.over).toBeNull()
  })
})
