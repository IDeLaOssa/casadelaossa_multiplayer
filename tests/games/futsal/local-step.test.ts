import { describe, expect, it } from 'vitest'
import { BALL_R, FIELD_H, FIELD_W, KEEPER_R, PLAYER_R, TICK_HZ, keeperY } from '../../../src/games/futsal/config'
import {
  CARRY_DIST,
  initialWorld,
  keeperObstacles,
  startPositions,
  step,
  type PlayerInput,
  type World,
} from '../../../src/games/futsal/physics'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }

function live(): World {
  const w = initialWorld()
  w.pauseMs = 0
  return w
}

describe('step con { local }: solo se simula un lado', () => {
  it('el otro jugador no se mueve ni corre su estado, aunque su entrada diga otra cosa', () => {
    const w = live()
    w.players.guest = { ...w.players.guest, x: 100, y: 200, vx: 50, vy: 0, state: 'steal', stateMs: 150 }
    const r = step(w, { host: { ...idle, mx: 1 }, guest: { ...idle, my: 1 } }, DT, { local: 'host' }).world
    expect(r.players.guest).toEqual(w.players.guest)
    expect(r.players.host.vx).toBeGreaterThan(0)
  })

  it('el otro jugador no toma el balón suelto; el local sí', () => {
    const w = live()
    w.ball = { x: 100, y: 200, vx: 0, vy: 0 }
    w.players.guest = { ...w.players.guest, x: 100, y: 200 + PLAYER_R }
    expect(step(w, { host: idle, guest: idle }, DT, { local: 'host' }).world.owner).toBeNull()
    expect(step(w, { host: idle, guest: idle }, DT, { local: 'guest' }).world.owner).toBe('guest')
    expect(step(w, { host: idle, guest: idle }, DT).world.owner).toBe('guest')
  })

  it('no resuelve robos (los decide la red)', () => {
    const w = live()
    w.owner = 'host'
    w.players.host = { ...w.players.host, x: 300, y: 600 }
    w.players.guest = { ...w.players.guest, x: 300, y: 540, state: 'steal', stateMs: 150 }
    expect(step(w, { host: idle, guest: idle }, DT, { local: 'host' }).world.owner).toBe('host')
    expect(step(w, { host: idle, guest: idle }, DT, { local: 'guest' }).world.owner).toBe('host')
    expect(step(w, { host: idle, guest: idle }, DT).world.owner).toBe('guest')
  })

  it('solo mueve al portero local; al separarse de un jugador, solo se mueve el local', () => {
    const w = live()
    w.ball = { x: 150, y: 500, vx: 0, vy: 0 }
    w.players.host = { ...w.players.host, x: 300, y: 520 }
    w.players.guest = { ...w.players.guest, x: 300, y: 490 }
    const r = step(w, { host: idle, guest: idle }, DT, { local: 'host' }).world
    expect(r.keepers.guest).toEqual(w.keepers.guest)
    expect(r.keepers.host.x).toBeLessThan(w.keepers.host.x)
    expect(r.players.guest.y).toBe(490)
    expect(r.players.host.y).toBeCloseTo(490 + 2 * PLAYER_R, 6)
  })

  it('sin opciones, step no cambia (los dos lados)', () => {
    const w = live()
    w.players.host = { ...w.players.host, x: 300, y: 520 }
    w.players.guest = { ...w.players.guest, x: 300, y: 490 }
    const r = step(w, { host: idle, guest: idle }, DT).world
    expect(r.players.host.y + r.players.guest.y).toBeCloseTo(1010, 6)
  })
})

describe('exportaciones para el controlador', () => {
  it('startPositions, keeperObstacles y CARRY_DIST', () => {
    const s = startPositions()
    expect(s.ball).toMatchObject({ x: FIELD_W / 2, y: FIELD_H / 2 })
    expect(s.players.host.y).toBe(0.75 * FIELD_H)
    const o = keeperObstacles(initialWorld())
    expect(o).toHaveLength(2)
    expect(o[0]).toMatchObject({ y: keeperY('host'), r: KEEPER_R })
    expect(CARRY_DIST).toBe(PLAYER_R + BALL_R + 2)
  })
})
