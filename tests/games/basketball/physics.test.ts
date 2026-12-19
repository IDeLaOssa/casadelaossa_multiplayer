import { describe, expect, it } from 'vitest'
import {
  CHECK,
  COURT_W,
  DRIBBLE_MS,
  NO_TOUCH_MS,
  PLAYER_R,
  PLAYER_SPEED,
  RIM,
  STUN_MS,
  TICK_HZ,
  BASKET_PAUSE_MS,
} from '../../../src/games/basketball/config'
import {
  type PlayerInput,
  type World,
  canShoot,
  checkReset,
  initialWorld,
  isThree,
  onPossessionChange,
  step,
} from '../../../src/games/basketball/physics'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0 }

function tick(w: World, host: Partial<PlayerInput> = {}, guest: Partial<PlayerInput> = {}) {
  return step(w, { host: { ...idle, ...host }, guest: { ...idle, ...guest } }, DT)
}
function hold(w: World, ticks: number, host: Partial<PlayerInput> = {}, guest: Partial<PlayerInput> = {}) {
  for (let i = 0; i < ticks; i++) w = tick(w, host, guest)
  return w
}

/** Anfitrión con el balón en (500, 350) mirando a la derecha; invitado lejos. */
function owned(): World {
  const w = initialWorld()
  w.pauseMs = 0
  w.players.host = { ...w.players.host, x: 500, y: 350, fx: 1, fy: 0 }
  w.players.guest = { ...w.players.guest, x: 300, y: 100 }
  w.owner = 'host'
  w.lastTouch = 'host'
  w.mustClear = null
  return w
}

describe('isThree', () => {
  it('el aro no, el punto de saque sí', () => {
    expect(isThree(RIM)).toBe(false)
    expect(isThree(CHECK)).toBe(true)
  })
  it('esquinas: {950,40} sí, {950,120} no', () => {
    expect(isThree({ x: 950, y: 40 })).toBe(true)
    expect(isThree({ x: 950, y: 120 })).toBe(false)
    expect(isThree({ x: 950, y: 660 })).toBe(true)
  })
  it('el arco: justo dentro y justo fuera', () => {
    expect(isThree({ x: RIM.x - 419, y: RIM.y })).toBe(false)
    expect(isThree({ x: RIM.x - 421, y: RIM.y })).toBe(true)
  })
})

describe('movimiento', () => {
  it('acelera hacia la derecha y respeta las paredes', () => {
    let w = hold(owned(), 30, { mx: 1 })
    expect(w.players.host.x).toBeGreaterThan(500)
    w = hold(w, 600, { mx: 1 })
    expect(w.players.host.x).toBe(COURT_W - PLAYER_R)
    w = hold(w, 600, { my: -1 })
    expect(w.players.host.y).toBe(PLAYER_R)
  })
  it('sin balón corre a PLAYER_SPEED', () => {
    let w = owned()
    w.owner = null
    w.ball = { x: 800, y: 600, z: 0, vx: 0, vy: 0, vz: 0 }
    w = hold(w, 40, { mx: -1 })
    expect(Math.abs(w.players.host.vx)).toBeCloseTo(PLAYER_SPEED, 0)
  })
  it('el balón llevado va pegado delante y bota en z entre 0 y 18', () => {
    let w = owned()
    let zmax = 0
    for (let i = 0; i < 60; i++) {
      w = tick(w)
      zmax = Math.max(zmax, w.ball.z)
      expect(w.ball.z).toBeGreaterThanOrEqual(0)
      expect(w.ball.z).toBeLessThanOrEqual(18 + 1e-9)
    }
    expect(zmax).toBeGreaterThan(10)
    expect(w.ball.x).toBeGreaterThan(w.players.host.x)
    expect(w.ball.y).toBeCloseTo(350, 3)
  })
})

describe('balón suelto', () => {
  it('rueda con rozamiento y rebota en la pared', () => {
    let w = owned()
    w.owner = null
    w.players.host.x = 100
    w.ball = { x: 960, y: 100, z: 0, vx: 800, vy: 0, vz: 0 }
    w = hold(w, 30)
    expect(w.ball.vx).toBeLessThan(0)
    expect(w.ball.x).toBeLessThanOrEqual(COURT_W)
    const v1 = Math.hypot(w.ball.vx, w.ball.vy)
    w = hold(w, 60)
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBeLessThan(v1)
  })
  it('rebota en el tablero', () => {
    let w = owned()
    w.owner = null
    w.players.host.x = 100
    w.ball = { x: 890, y: 350, z: 0, vx: 600, vy: 0, vz: 0 }
    w = hold(w, 20)
    expect(w.ball.vx).toBeLessThan(0)
    expect(w.ball.x).toBeLessThan(914)
  })
  it('quien lo toca lo coge; no dentro de noTouch', () => {
    let w = owned()
    w.owner = null
    w.lastTouch = null
    w.ball = { x: 520, y: 350, z: 0, vx: 0, vy: 0, vz: 0 }
    w.noTouch.host = NO_TOUCH_MS
    w = tick(w)
    expect(w.owner).toBeNull()
    w = hold(w, Math.ceil(NO_TOUCH_MS / (1000 * DT)) + 1)
    expect(w.owner).toBe('host')
  })
})

describe('crossover y robo', () => {
  function duel(): World {
    const w = owned()
    w.players.host = { ...w.players.host, x: 650, y: 350 }
    w.players.guest = { ...w.players.guest, x: 600, y: 350 }
    return w
  }
  it('sin crossover, el robo quita el balón y el ladrón debe sacar', () => {
    let w = tick(duel(), {}, { steal: 1 })
    expect(w.owner).toBe('guest')
    expect(w.mustClear).toBe('guest')
    expect(w.lastTouch).toBe('guest')
    w = hold(w, 5)
    expect(w.players.guest.state).toBe('free')
  })
  it('con crossover el defensor queda descolocado 600 ms', () => {
    let w = tick(duel(), { dribble: 1 })
    expect(w.players.host.state).toBe('dribble')
    expect(DRIBBLE_MS).toBe(250)
    w = tick(w, {}, { steal: 1 })
    expect(w.owner).toBe('host')
    expect(w.players.guest.state).toBe('stunned')
    expect(w.players.guest.stateMs).toBeGreaterThan(STUN_MS - 40)
  })
  it('con el propio tiro en el aire no hay crossover', () => {
    let w = hold(owned(), 30, { shoot: true })
    w = tick(w)
    expect(w.shot?.by).toBe('host')
    w = tick(w, { dribble: 1 })
    expect(w.players.host.state).toBe('free')
    expect(w.players.host.dribbleCd).toBe(0)
  })
})

describe('reloj a 0 sin empate', () => {
  it('no sale ningún tiro nuevo (la carga se cancela)', () => {
    const w0 = owned()
    w0.clockMs = 0
    w0.score = { host: 2, guest: 0 }
    let w = step(w0, { host: { ...idle, shoot: true }, guest: idle }, DT, { holdTimeUp: true })
    for (let i = 0; i < 30; i++) w = step(w, { host: { ...idle, shoot: true }, guest: idle }, DT, { holdTimeUp: true })
    w = step(w, { host: idle, guest: idle }, DT, { holdTimeUp: true })
    expect(w.shot).toBeNull()
    expect(w.over).toBeNull()
    w = tick(w)
    expect(w.over).toBe('host')
  })
})

describe('regla de sacar (mustClear)', () => {
  it('rebote defensivo: mustClear y no carga el tiro hasta salir de la línea de 3', () => {
    let w = owned()
    w.owner = null
    w.lastTouch = 'host' // el anfitrión tiró
    w.players.guest = { ...w.players.guest, x: 700, y: 350, fx: 1, fy: 0 }
    onPossessionChange(w, 'guest', 'rebound')
    expect(w.owner).toBe('guest')
    expect(w.mustClear).toBe('guest')
    expect(canShoot(w, 'guest')).toBe(false)
    expect(canShoot(w, 'host')).toBe(false)
    // sale hacia atrás hasta cruzar la línea de 3
    for (let i = 0; i < 600 && w.mustClear; i++) {
      expect(canShoot(w, 'guest')).toBe(false)
      w = tick(w, {}, { mx: -1, shoot: true })
    }
    expect(w.mustClear).toBeNull()
    expect(isThree(w.players.guest)).toBe(true)
    expect(canShoot(w, 'guest')).toBe(true)
  })
  it('rebote ofensivo: puede tirar sin salir', () => {
    const w = owned()
    w.owner = null
    w.lastTouch = 'host'
    w.mustClear = null
    onPossessionChange(w, 'host', 'rebound')
    expect(w.owner).toBe('host')
    expect(w.mustClear).toBeNull()
    expect(canShoot(w, 'host')).toBe(true)
  })
  it('rebote ofensivo no cambia un mustClear previo', () => {
    const w = owned()
    w.owner = null
    w.lastTouch = 'host'
    w.mustClear = 'guest'
    onPossessionChange(w, 'host', 'rebound')
    expect(w.mustClear).toBe('guest')
  })
  it('robo y tapón: el que los hace debe sacar; check lo limpia', () => {
    let w = owned()
    onPossessionChange(w, 'guest', 'steal')
    expect(w.mustClear).toBe('guest')
    w = owned()
    w.owner = null
    w.lastTouch = 'host'
    onPossessionChange(w, 'guest', 'block')
    expect(w.mustClear).toBe('guest')
    onPossessionChange(w, 'guest', 'check')
    expect(w.mustClear).toBeNull()
  })
  it('canShoot: exige tener el balón', () => {
    const w = owned()
    expect(canShoot(w, 'host')).toBe(true)
    expect(canShoot(w, 'guest')).toBe(false)
  })
  it('un balón suelto tras rebote del rival cuenta como defensivo al cogerlo', () => {
    let w = owned()
    w.owner = null
    w.lastTouch = 'host'
    w.players.guest = { ...w.players.guest, x: 700, y: 350 }
    w.ball = { x: 700, y: 350, z: 0, vx: 0, vy: 0, vz: 0 }
    w = tick(w)
    expect(w.owner).toBe('guest')
    expect(w.mustClear).toBe('guest')
  })
})

describe('checkReset', () => {
  it('el que saca queda fuera de la línea de 3, sin mustClear y con pausa', () => {
    const w0 = owned()
    w0.mustClear = 'host'
    w0.score = { host: 2, guest: 3 }
    for (const to of ['host', 'guest'] as const) {
      const w = checkReset(w0, to)
      expect(w.owner).toBe(to)
      expect(w.lastTouch).toBe(to)
      expect(w.mustClear).toBeNull()
      expect(w.shot).toBeNull()
      expect(isThree(w.players[to])).toBe(true)
      expect(isThree(w.ball)).toBe(true)
      expect(w.ball.x).toBeCloseTo(CHECK.x, 6)
      expect(w.ball.y).toBeCloseTo(CHECK.y, 6)
      expect(w.pauseMs).toBe(BASKET_PAUSE_MS)
      expect(w.score).toEqual({ host: 2, guest: 3 })
      const o = to === 'host' ? 'guest' : 'host'
      expect(w.players[o].x - w.ball.x).toBeGreaterThan(100)
    }
  })
  it('initialWorld: anfitrión con el balón en CHECK', () => {
    const w = initialWorld()
    expect(w.owner).toBe('host')
    expect(w.ball.x).toBeCloseTo(CHECK.x, 6)
    expect(w.pauseMs).toBe(1000)
    expect(w.shot).toBeNull()
  })
})

describe('step', () => {
  it('durante la pausa el balón sigue al jugador', () => {
    let w = initialWorld()
    w = hold(w, 10, { mx: -1 })
    expect(w.pauseMs).toBeLessThan(1000)
    expect(Math.hypot(w.ball.x - w.players.host.x, w.ball.y - w.players.host.y)).toBeCloseTo(36, 3)
  })
  it('mantener shoot con mustClear no entra en shooting (por step)', () => {
    const w0 = owned()
    w0.mustClear = 'host'
    const w = hold(w0, 30, { shoot: true })
    expect(w.players.host.state).toBe('free')
    expect(w.shot).toBeNull()
    expect(w.owner).toBe('host')
  })
})
