import { describe, expect, it } from 'vitest'
import {
  CHARGE_MS,
  DRIBBLE_CD_MS,
  DRIBBLE_MS,
  NO_TOUCH_MS,
  PLAYER_R,
  PLAYER_SPEED,
  PLAYER_SPEED_BALL,
  SHOT_MAX,
  SHOT_MIN,
  STUN_MS,
  TICK_HZ,
} from '../../../src/games/futsal/config'
import {
  type PlayerInput,
  type World,
  initialWorld,
  step,
} from '../../../src/games/futsal/physics'

const DT = 1 / TICK_HZ
const MS = 1000 * DT
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }

/** Anfitrión con el balón en (300, 700) mirando arriba; invitado lejos, arriba a la derecha. */
function owned(): World {
  const w = initialWorld()
  w.pauseMs = 0
  w.players.host = { ...w.players.host, x: 300, y: 700, fx: 0, fy: -1 }
  w.players.guest = { ...w.players.guest, x: 560, y: 100 }
  w.owner = 'host'
  w.ball = { x: 300, y: 700 - (PLAYER_R + 12), vx: 0, vy: 0 }
  return w
}

function tick(w: World, host: Partial<PlayerInput> = {}, guest: Partial<PlayerInput> = {}) {
  return step(w, { host: { ...idle, ...host }, guest: { ...idle, ...guest } }, DT).world
}

function hold(w: World, ticks: number, host: Partial<PlayerInput> = {}, guest: Partial<PlayerInput> = {}) {
  for (let i = 0; i < ticks; i++) w = tick(w, host, guest)
  return w
}

const speed = (w: World) => Math.hypot(w.ball.vx, w.ball.vy)

describe('chute con carga', () => {
  it('con 500 ms de carga el balón sale a ~775 u/s en la dirección de encare', () => {
    let w = hold(owned(), Math.round(CHARGE_MS / 2 / MS), { shoot: true })
    expect(w.players.host.charging).toBe(true)
    expect(w.players.host.charge).toBeCloseTo(0.5, 2)
    expect(w.owner).toBe('host')
    w = tick(w, { shoot: false })
    expect(w.owner).toBeNull()
    expect(w.players.host.charge).toBe(0)
    expect(w.players.host.charging).toBe(false)
    expect(w.ball.vy).toBeLessThan(0)
    expect(Math.abs(w.ball.vx)).toBeLessThan(1e-6)
    const expected = SHOT_MIN + (SHOT_MAX - SHOT_MIN) / 2
    expect(speed(w)).toBeGreaterThan(expected * 0.97)
    expect(speed(w)).toBeLessThanOrEqual(expected)
  })

  it('con carga máxima (y sin pasarse) el balón sale a ~1100 u/s', () => {
    let w = hold(owned(), 120, { shoot: true })
    expect(w.players.host.charge).toBe(1)
    w = tick(w, { shoot: false })
    expect(speed(w)).toBeGreaterThan(SHOT_MAX * 0.97)
    expect(speed(w)).toBeLessThanOrEqual(SHOT_MAX)
  })

  it('suma la velocidad del jugador', () => {
    let w = hold(owned(), 10, { shoot: true, mx: 1 })
    const vx = w.players.host.vx
    expect(vx).toBeGreaterThan(100)
    w = tick(w, { shoot: false, mx: 1 })
    expect(w.ball.vx).toBeGreaterThan(0)
  })

  it('chutar sin posesión no hace nada', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    let w = hold(w0, 20, { shoot: true })
    expect(w.players.host.charging).toBe(false)
    expect(w.players.host.charge).toBe(0)
    w = tick(w, { shoot: false })
    expect(w.ball).toEqual({ x: 100, y: 300, vx: 0, vy: 0 })
  })

  it('tras chutar, el mismo jugador no recupera el balón en 250 ms', () => {
    let w = hold(owned(), 10, { shoot: true })
    w = tick(w, { shoot: false })
    expect(w.noTouch.host).toBeGreaterThan(NO_TOUCH_MS - 20)
    // aunque el balón se quede pegado a él, no lo toma mientras dure noTouch
    w.ball = { x: w.players.host.x, y: w.players.host.y - 20, vx: 0, vy: 0 }
    w = hold(w, 10)
    expect(w.owner).toBeNull()
    w.ball = { x: w.players.host.x, y: w.players.host.y - 20, vx: 0, vy: 0 }
    w = hold(w, 10)
    expect(w.owner).toBe('host')
  })

  it('si pierde el balón cargando, la carga se anula', () => {
    let w = hold(owned(), 20, { shoot: true })
    expect(w.players.host.charge).toBeGreaterThan(0)
    w.owner = null
    w.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    w = tick(w, { shoot: true })
    expect(w.players.host.charge).toBe(0)
    expect(w.players.host.charging).toBe(false)
  })
})

describe('regate', () => {
  it('pasa a dribble, va más rápido y no se repite hasta 2500 ms', () => {
    let w = tick(owned(), { dribble: 1 })
    expect(w.players.host.state).toBe('dribble')
    expect(w.players.host.dribbleCd).toBeGreaterThan(DRIBBLE_CD_MS - 20)
    let maxV = 0
    for (let i = 0; i < 12; i++) {
      w = tick(w, { dribble: 1 })
      maxV = Math.max(maxV, Math.hypot(w.players.host.vx, w.players.host.vy))
    }
    expect(maxV).toBeGreaterThan(PLAYER_SPEED_BALL * 1.5)
    expect(w.players.host.vy).toBeLessThan(0) // en la dirección de encare
    w = hold(w, Math.ceil(DRIBBLE_MS / MS), { dribble: 1 })
    expect(w.players.host.state).toBe('free')
    // nueva pulsación en recarga: nada
    w = tick(w, { dribble: 2 })
    expect(w.players.host.state).toBe('free')
    // al acabar la recarga sí
    w = hold(w, Math.ceil(DRIBBLE_CD_MS / MS), { dribble: 2 })
    w = tick(w, { dribble: 3 })
    expect(w.players.host.state).toBe('dribble')
  })

  it('sin posesión no hace nada y la pulsación se consume', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    let w = tick(w0, { dribble: 1 })
    expect(w.players.host.state).toBe('free')
    expect(w.players.host.dribbleCd).toBe(0)
    w.owner = 'host' // la pulsación 1 ya está gastada
    w = tick(w, { dribble: 1 })
    expect(w.players.host.state).toBe('free')
  })

  it('un contador que sube dos veces en un paso dispara una sola acción', () => {
    const w = tick(owned(), { dribble: 2 })
    expect(w.players.host.state).toBe('dribble')
    expect(w.players.host.stateMs).toBeGreaterThan(DRIBBLE_MS - 20)
    expect(w.players.host.stateMs).toBeLessThanOrEqual(DRIBBLE_MS)
    expect(w.lastPresses.host.dribble).toBe(2)
  })

  it('mantener el contador igual no repite la acción', () => {
    let w = tick(owned(), { dribble: 1 })
    w = hold(w, 240, { dribble: 1 }) // 4 s, más que la recarga
    expect(w.players.host.dribbleCd).toBe(0)
    expect(w.players.host.state).toBe('free')
  })
})

describe('robo', () => {
  /** El anfitrión lleva el balón en (300,700); el invitado a `d` u por detrás (debajo). */
  function duel(d: number): World {
    const w = owned()
    w.players.guest = { ...w.players.guest, x: 300, y: 700 + d, fx: 0, fy: -1 }
    return w
  }

  it('en alcance quita el balón y el antiguo dueño queda con noTouch', () => {
    const w = tick(duel(60), {}, { steal: 1 })
    expect(w.owner).toBe('guest')
    expect(w.noTouch.host).toBeGreaterThan(NO_TOUCH_MS - 20)
    expect(w.players.guest.stealCd).toBeGreaterThan(700)
  })

  it('fuera de alcance no quita nada', () => {
    let w = tick(duel(120), {}, { steal: 1 })
    expect(w.players.guest.state).toBe('steal')
    w = hold(w, 20, {}, { steal: 1 })
    expect(w.owner).toBe('host')
  })

  it('en recarga no se puede robar', () => {
    let w = tick(duel(120), {}, { steal: 1 })
    w = hold(w, 15, {}, { steal: 1 }) // el robo fallido termina; sigue en recarga
    expect(w.players.guest.state).toBe('free')
    w.players.guest.y = 760
    w = tick(w, {}, { steal: 2 })
    expect(w.owner).toBe('host')
    expect(w.players.guest.state).toBe('free')
  })

  it('con posesión propia no se puede robar y la pulsación se consume', () => {
    const w0 = duel(60)
    w0.owner = 'guest' // el invitado ya lleva el balón
    let w = tick(w0, {}, { steal: 1 })
    expect(w.players.guest.state).toBe('free')
    expect(w.players.guest.stealCd).toBe(0)
    w.owner = 'host' // la pulsación 1 ya está gastada
    w = tick(w, {}, { steal: 1 })
    expect(w.owner).toBe('host')
    expect(w.players.guest.state).toBe('free')
  })

  it('contra un regate activo el robo falla y el defensor queda 600 ms descolocado', () => {
    let w = tick(duel(50), { dribble: 1 })
    expect(w.players.host.state).toBe('dribble')
    w = tick(w, { dribble: 1 }, { steal: 1 })
    expect(w.owner).toBe('host')
    expect(w.players.guest.state).toBe('stunned')
    expect(w.players.guest.stateMs).toBeGreaterThan(STUN_MS - 20)
    const { x, y } = w.players.guest
    w = hold(w, 20, { dribble: 1 }, { mx: 1, my: -1, steal: 1, shoot: true })
    expect(w.players.guest.x).toBeCloseTo(x, 6)
    expect(w.players.guest.y).toBeCloseTo(y, 6)
    expect(w.players.guest.vx).toBe(0)
    expect(w.players.guest.vy).toBe(0)
    w = hold(w, Math.ceil(STUN_MS / MS), { dribble: 1 }, { steal: 1 })
    expect(w.players.guest.state).toBe('free')
  })
})

describe('giro con balón', () => {
  it('la dirección de encare gira como mucho 720°/s y el balón no salta', () => {
    const w0 = owned()
    let w = tick(w0, { my: 1 }) // da media vuelta
    const ang = Math.atan2(w.players.host.fy, w.players.host.fx)
    expect(Math.abs(ang - -Math.PI / 2)).toBeLessThanOrEqual((4 * Math.PI) / 60 + 1e-6)
    expect(Math.hypot(w.players.host.fx, w.players.host.fy)).toBeCloseTo(1, 9)
    let prev = { ...w.ball }
    let maxJump = 0
    for (let i = 0; i < 25; i++) {
      w = tick(w, { my: 1 })
      maxJump = Math.max(maxJump, Math.hypot(w.ball.x - prev.x, w.ball.y - prev.y))
      prev = { ...w.ball }
    }
    expect(w.players.host.fy).toBeGreaterThan(0.99)
    expect(maxJump).toBeLessThan(15) // antes podía saltar 64 u
  })

  it('sin balón la dirección de encare cambia de golpe', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    const w = tick(w0, { my: 1 })
    expect(w.players.host.fy).toBeCloseTo(1, 9)
  })
})


describe('estados de acción: casos límite', () => {
  it('chutar durante un regate lo termina: no sigue a 1,8× sin balón', () => {
    let w = tick(owned(), { dribble: 1 })
    expect(w.players.host.state).toBe('dribble')
    w = hold(w, 5, { dribble: 1, shoot: true })
    w = tick(w, { dribble: 1, shoot: false })
    expect(w.owner).toBeNull()
    expect(w.players.host.state).toBe('free')
    expect(w.players.host.stateMs).toBe(0)
    w = hold(w, 30, { dribble: 1, mx: 0, my: -1 })
    expect(Math.hypot(w.players.host.vx, w.players.host.vy)).toBeLessThanOrEqual(PLAYER_SPEED + 1e-6)
  })

  it('perder el balón contra el portero durante un regate lo termina', () => {
    const w0 = owned()
    w0.players.host = { ...w0.players.host, x: 300, y: 880, fx: 0, fy: 1 }
    w0.ball = { x: 300, y: 880 + PLAYER_R + 12, vx: 0, vy: 0 }
    let w = tick(w0, { dribble: 1, mx: 0, my: 1 })
    expect(w.players.host.state).toBe('dribble')
    w = hold(w, 10, { dribble: 1, mx: 0, my: 1 })
    expect(w.owner).toBeNull()
    expect(w.players.host.state).toBe('free')
  })

  it('robar con el balón suelto no hace nada al balón, pero gasta la recarga', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 300, y: 300, vx: 0, vy: 0 }
    const w = tick(w0, {}, { steal: 1 })
    expect(w.owner).toBeNull()
    expect(w.ball.x).toBeCloseTo(300, 6)
    expect(w.players.guest.state).toBe('steal')
    expect(w.players.guest.stealCd).toBeGreaterThan(0)
  })

  it('un jugador descolocado no chuta ni regatea', () => {
    const w0 = owned()
    w0.players.host.state = 'stunned'
    w0.players.host.stateMs = STUN_MS
    let w = hold(w0, 10, { shoot: true, dribble: 1 })
    expect(w.owner).toBe('host')
    expect(w.players.host.state).toBe('stunned')
    expect(w.players.host.charging).toBe(false)
    expect(w.players.host.charge).toBe(0)
    expect(w.players.host.dribbleCd).toBe(0)
    w = tick(w, { shoot: false, dribble: 1 })
    expect(w.owner).toBe('host')
  })

  it('un jugador descolocado no recoge el balón suelto', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 300, y: 700 - 15, vx: 0, vy: 0 }
    w0.players.host.state = 'stunned'
    w0.players.host.stateMs = STUN_MS
    let w = hold(w0, 10)
    expect(w.owner).toBeNull()
    w = hold(w, Math.ceil(STUN_MS / MS), {})
    expect(w.owner).toBe('host')
  })
})

describe('Shift contextual (regate y robo a la vez)', () => {
  it('Shift con balón regatea y no deja robo pendiente', () => {
    let w = tick(owned(), { dribble: 1, steal: 1 })
    expect(w.players.host.state).toBe('dribble')
    expect(w.lastPresses.host.steal).toBe(1)
    // pierde el balón y sigue con los mismos contadores: nunca pasa a robar
    w.owner = null
    w.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    for (let i = 0; i < 90; i++) {
      w = tick(w, { dribble: 1, steal: 1 })
      expect(w.players.host.state).not.toBe('steal')
    }
  })

  it('Shift sin balón roba y no regatea', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    const w = tick(w0, { dribble: 1, steal: 1 })
    expect(w.players.host.state).toBe('steal')
    expect(w.players.host.dribbleCd).toBe(0)
  })

  it('el botón táctil Regate sin balón no roba', () => {
    const w0 = owned()
    w0.owner = null
    w0.ball = { x: 100, y: 300, vx: 0, vy: 0 }
    const w = tick(w0, { dribble: 1 })
    expect(w.players.host.state).not.toBe('steal')
  })
})
