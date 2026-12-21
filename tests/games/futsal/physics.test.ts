import { describe, expect, it, vi } from 'vitest'
import {
  BALL_MAX_SPEED,
  BALL_R,
  FIELD_H,
  FIELD_W,
  AIM_MAX_DEG,
  GOAL_PAUSE_MS,
  PLAYER_R,
  PLAYER_SPEED,
  PLAYER_SPEED_BALL,
  TICK_HZ,
} from '../../../src/games/futsal/config'
import {
  type PlayerInput,
  type Side,
  type World,
  drift,
  initialWorld,
  shotDir,
  step,
} from '../../../src/games/futsal/physics'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }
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

  it('con el balón controlado la velocidad máxima es PLAYER_SPEED_BALL', () => {
    let w = live()
    w.players.host.x = 100
    w.players.host.y = 700
    w.players.host.fx = 1
    w.players.host.fy = 0
    w.owner = 'host'
    w.ball = { x: 134, y: 700, vx: 0, vy: 0 }
    let maxV = 0
    for (let i = 0; i < 30; i++) {
      w = step(w, { host: { ...idle, mx: 1 }, guest: idle }, DT).world
      maxV = Math.max(maxV, w.players.host.vx)
    }
    expect(w.owner).toBe('host')
    expect(maxV).toBeCloseTo(PLAYER_SPEED_BALL, 5)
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
  it('la velocidad máxima del balón es 1150 u/s y se acota en el paso', () => {
    expect(BALL_MAX_SPEED).toBe(1150)
    const w = live()
    w.ball = { x: 300, y: 600, vx: 0, vy: -5000 }
    const out = step(w, idles, DT).world
    expect(Math.hypot(out.ball.vx, out.ball.vy)).toBeLessThanOrEqual(1150 + 1e-6)
  })

  it('a velocidad máxima contra la banda rebota y no la atraviesa', () => {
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

  it('a velocidad máxima hacia la boca con el portero apartado es gol del atacante', () => {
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
    // justo tras el rebote (sin la fricción de los ticks siguientes) sale con la velocidad mínima
    let cur = w
    for (let i = 0; i < 60 && cur.ball.vy >= 0; i++) cur = step(cur, idles, DT).world
    expect(cur.score).toEqual({ host: 0, guest: 0 })
    expect(cur.ball.vy).toBeLessThanOrEqual(-350 * 0.97)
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

describe('drift con obstáculos', () => {
  it('un obstáculo en el camino frena y devuelve el balón', () => {
    let b = { x: 300, y: 600, vx: 0, vy: -900 }
    for (let i = 0; i < 20; i++) {
      b = drift(b, DT, [{ x: 300, y: 500, r: 22 }])
      expect(b.y).toBeGreaterThanOrEqual(500 + 22 + BALL_R - 1e-6)
    }
    expect(b.vy).toBeGreaterThan(0)
  })

  it('sin obstáculos el mismo balón lo atraviesa', () => {
    let b = { x: 300, y: 600, vx: 0, vy: -900 }
    for (let i = 0; i < 20; i++) b = drift(b, DT)
    expect(b.y).toBeLessThan(500)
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

describe('balón llevado y gol', () => {
  function carrying(x: number): World {
    const w = live()
    w.players.host.x = x
    w.players.host.y = PLAYER_R + 8
    w.players.host.fx = 0
    w.players.host.fy = -1
    w.owner = 'host'
    w.ball = { x, y: PLAYER_R + 8 - 34, vx: 0, vy: 0 }
    return w
  }

  it('cruzando la línea entre los postes es gol', () => {
    const r = run(carrying(300), 5)
    expect(r.goal).toBe('host')
    expect(r.w.score).toEqual({ host: 1, guest: 0 })
  })

  it('por fuera de los postes no es gol: la banda lo frena', () => {
    const r = run(carrying(100), 5)
    expect(r.goal).toBeNull()
    expect(r.w.ball.y).toBeGreaterThanOrEqual(BALL_R - 1e-9)
  })
})

describe('step', () => {
  it('con la partida terminada no cambia nada', () => {
    const w = live()
    w.over = 'host'
    w.ball = { x: 300, y: 500, vx: 300, vy: 100 }
    const snap = JSON.stringify(w)
    const r = step(w, { host: { ...idle, mx: 1 }, guest: idle }, DT)
    expect(JSON.stringify(r.world)).toBe(snap)
    expect(r.goal).toBeNull()
  })

  it('durante la pausa de saque el balón y la posesión no cambian', () => {
    const w = initialWorld()
    w.players.host.x = 300
    w.players.host.y = 520
    w.ball = { x: 300, y: 495, vx: 100, vy: 0 } // al alcance del anfitrión
    for (let i = 0; i < 10; i++) {
      const r = step(w, { host: { ...idle, mx: 1 }, guest: idle }, DT)
      expect(r.world.pauseMs).toBeGreaterThan(0)
      expect(r.world.ball).toEqual(w.ball)
      expect(r.world.owner).toBeNull()
      w.pauseMs = r.world.pauseMs
    }
  })

  it('tras un gol se recolocan las posiciones sin leer el reloj del partido (localStorage)', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const w = live() // matchMs() se lee aquí, antes de espiar
    const spy = vi.spyOn(Storage.prototype, 'getItem')
    w.clockMs = 12_345
    w.keepers.host.x = 50
    w.ball = { x: 300, y: 850, vx: 0, vy: BALL_MAX_SPEED }
    const r = run(w, 60)
    expect(r.goal).toBe('guest')
    expect(r.w.clockMs).toBeGreaterThan(12_000) // el gol no recarga el reloj
    expect(r.w.clockMs).toBeLessThan(12_345)
    expect(r.w.players.host).toMatchObject({ x: FIELD_W / 2, y: 0.75 * FIELD_H, vx: 0, fy: -1 })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
    vi.unstubAllEnvs()
  })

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

describe('shotDir (apuntar con el ratón)', () => {
  const RAD = Math.PI / 180
  // Encare hacia arriba (0, −1) desde (300, 500).
  const p = { x: 300, y: 500, fx: 0, fy: -1 }
  /** Puntero a `deg` grados del encare (positivo = giro a la derecha), a 200 u. */
  const at = (deg: number) => ({ x: p.x + Math.sin(deg * RAD) * 200, y: p.y - Math.cos(deg * RAD) * 200 })
  /** Ángulo (grados, positivo = derecha) de un vector respecto al encare (0, −1). */
  const ang = (d: { x: number; y: number }) => (Math.atan2(d.x, -d.y) / RAD)

  it('el máximo es 20°', () => expect(AIM_MAX_DEG).toBe(20))

  it('sin puntero, recto', () => {
    expect(shotDir(p, null)).toEqual({ x: 0, y: -1 })
  })

  it('puntero a 10° del encare: sale a 10°', () => {
    expect(ang(shotDir(p, at(10)))).toBeCloseTo(10, 9)
    expect(ang(shotDir(p, at(-10)))).toBeCloseTo(-10, 9)
  })

  it('puntero a 45° a cada lado: se limita a ±20°', () => {
    expect(ang(shotDir(p, at(45)))).toBeCloseTo(20, 9)
    expect(ang(shotDir(p, at(-45)))).toBeCloseTo(-20, 9)
  })

  it('el resultado es unitario', () => {
    const d = shotDir(p, at(33))
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 12)
  })

  it('puntero a más de 90° o en el borde exacto de los 90°: recto', () => {
    expect(shotDir(p, at(100))).toEqual({ x: 0, y: -1 })
    expect(shotDir(p, at(-170))).toEqual({ x: 0, y: -1 })
    expect(shotDir(p, { x: p.x + 200, y: p.y })).toEqual({ x: 0, y: -1 }) // 90° justos
  })

  it('puntero sobre el propio jugador (vector nulo): recto, sin NaN', () => {
    const d = shotDir(p, { x: p.x, y: p.y })
    expect(d).toEqual({ x: 0, y: -1 })
    expect(Number.isNaN(d.x) || Number.isNaN(d.y)).toBe(false)
  })

  it('kick usa shotDir: con carga y puntero a 45°, el balón sale a 20° del encare', () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.players.host = { ...w.players.host, x: 300, y: 700, fx: 0, fy: -1 }
    w.players.guest = { ...w.players.guest, x: 560, y: 100 }
    w.owner = 'host'
    w.ball = { x: 300, y: 700 - (PLAYER_R + 12), vx: 0, vy: 0 }
    const aim = { x: 300 + 200 * Math.sin(45 * RAD), y: 700 - 200 * Math.cos(45 * RAD) }
    const input = (shoot: boolean) => ({ host: { ...idle, shoot, aim }, guest: idle })
    let cur = w
    for (let i = 0; i < 10; i++) cur = step(cur, input(true), 1 / TICK_HZ).world
    cur = step(cur, input(false), 1 / TICK_HZ).world
    const pl = cur.players.host
    const rel = { x: cur.ball.vx - pl.vx, y: cur.ball.vy - pl.vy }
    expect(cur.owner).toBeNull()
    expect(ang(rel)).toBeCloseTo(20, 6)
  })
})
