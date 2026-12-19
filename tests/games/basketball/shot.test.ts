import { describe, expect, it } from 'vitest'
import { CHECK, NO_TOUCH_MS, RIM, TICK_HZ } from '../../../src/games/basketball/config'
import { type PlayerInput, type World, initialWorld, step } from '../../../src/games/basketball/physics'
import {
  BLOCK_REACH,
  GREEN_CENTER,
  advanceShot,
  blockShot,
  greenHalfWidth,
  meterValue,
  releaseShot,
  shotSeed,
} from '../../../src/games/basketball/shot'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0 }

/** Anfitrión con el balón en (x,y); invitado lejos. */
function at(x: number, y: number): World {
  const w = initialWorld()
  w.pauseMs = 0
  w.players.host = { ...w.players.host, x, y, fx: 1, fy: 0 }
  w.players.guest = { ...w.players.guest, x: 100, y: 650 }
  w.owner = 'host'
  w.lastTouch = 'host'
  w.mustClear = null
  return w
}
function fly(w: World): { world: World; basket: { by: 'host' | 'guest'; points: 2 | 3 } | null } {
  let r = { world: w, basket: null as ReturnType<typeof advanceShot>['basket'] }
  for (let i = 0; i < 600 && r.world.shot; i++) r = advanceShot(r.world, DT)
  return r
}

describe('medidor y franja', () => {
  it('meterValue: triangular', () => {
    expect(meterValue(0)).toBe(0)
    expect(meterValue(600)).toBe(1)
    expect(meterValue(1200)).toBeCloseTo(0, 9)
    expect(meterValue(300)).toBeCloseTo(0.5, 9)
  })
  it('greenHalfWidth por distancia', () => {
    expect(greenHalfWidth(80, false)).toBe(0.25)
    expect(greenHalfWidth(480, false)).toBeCloseTo(0.06, 9)
    expect(greenHalfWidth(700, false)).toBe(0.04)
    expect(greenHalfWidth(300, true)).toBeCloseTo(greenHalfWidth(300, false) / 2, 9)
  })
})

describe('tiro', () => {
  it('en el centro de la franja entra: 2 dentro de la línea, 3 fuera, saca el rival', () => {
    for (const [x, pts] of [[700, 2], [400, 3]] as const) {
      const w = releaseShot(at(x, 350), 'host', GREEN_CENTER, 1, 7)
      expect(w.shot?.make).toBe(true)
      const r = fly(w)
      expect(r.basket).toEqual({ by: 'host', points: pts })
      expect(r.world.score.host).toBe(pts)
      expect(r.world.shot).toBeNull()
      expect(r.world.owner).toBe('guest')
      expect(r.world.ball.x).toBe(CHECK.x)
    }
  })
  it('fuera de la franja falla: balón suelto junto al aro, lastTouch del tirador', () => {
    const r = fly(releaseShot(at(600, 350), 'host', 0.1, 1, 7))
    expect(r.basket).toBeNull()
    expect(r.world.owner).toBeNull()
    expect(r.world.lastTouch).toBe('host')
    expect(r.world.shot).toBeNull()
    expect(r.world.score.host).toBe(0)
    expect(Math.hypot(r.world.ball.x - RIM.x, r.world.ball.y - RIM.y)).toBeLessThan(20)
    expect(Math.hypot(r.world.ball.vx, r.world.ball.vy)).toBeGreaterThanOrEqual(260)
    expect(r.world.noTouch.host).toBe(NO_TOUCH_MS)
  })
  it('misma seed → mismo rebote; otra seed → otro', () => {
    const a = fly(releaseShot(at(600, 350), 'host', 0.1, 1, 99)).world.ball
    const b = fly(releaseShot(at(600, 350), 'host', 0.1, 2, 99)).world.ball
    const c = fly(releaseShot(at(600, 350), 'host', 0.1, 3, 5)).world.ball
    expect(a).toEqual(b)
    expect(c.vx !== a.vx || c.vy !== a.vy).toBe(true)
  })
  it('con el rival encima la franja es más estrecha', () => {
    const free = at(600, 350)
    const tight = at(600, 350)
    tight.players.guest = { ...tight.players.guest, x: 650, y: 350 } // entre tirador y aro
    const behind = at(600, 350)
    behind.players.guest = { ...behind.players.guest, x: 540, y: 350 } // a su espalda: no defiende
    const m = GREEN_CENTER + 0.1 // dist 288 → semianchura ≈ 0.09 libre, 0.045 defendido
    expect(releaseShot(free, 'host', m, 1, 1).shot?.make).toBe(true)
    expect(releaseShot(tight, 'host', m, 1, 1).shot?.make).toBe(false)
    expect(releaseShot(behind, 'host', m, 1, 1).shot?.make).toBe(true)
  })
  it('el balón sube en arco hasta ~200 y vuelve', () => {
    let w = releaseShot(at(400, 350), 'host', GREEN_CENTER, 1, 1)
    let max = 0
    while (w.shot) {
      w = advanceShot(w, DT).world
      max = Math.max(max, w.ball.z)
    }
    expect(max).toBeGreaterThan(190)
    expect(max).toBeLessThanOrEqual(200)
  })
  it('canasta que llega a 21 (desde 19 con un triple) termina el partido', () => {
    const w = at(400, 350)
    w.score.host = 19
    const r = fly(releaseShot(w, 'host', GREEN_CENTER, 1, 1))
    expect(r.world.score.host).toBe(22)
    expect(r.world.over).toBe('host')
  })
  it('canasta de oro: la siguiente canasta gana', () => {
    const w = at(700, 350)
    w.golden = true
    w.score = { host: 5, guest: 5 }
    expect(fly(releaseShot(w, 'host', GREEN_CENTER, 1, 1)).world.over).toBe('host')
  })
  it('blockShot: balón suelto alejándose del aro y sin tiro', () => {
    let w = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    w = advanceShot(w, 0.1).world
    const b = blockShot(w, 'guest')
    expect(b.shot).toBeNull()
    expect(b.owner).toBeNull()
    expect(b.lastTouch).toBe('host')
    expect(b.ball.vx).toBeLessThan(0) // se aleja del aro (el tirador está a su izquierda)
  })
  it('shotSeed es determinista', () => {
    expect(shotSeed(10, 1)).toBe(shotSeed(10, 1))
    expect(shotSeed(10, 1)).not.toBe(shotSeed(10, 2))
  })
})

describe('tiro dentro de step', () => {
  it('mantener y soltar: quieto mientras carga, lanza con el medidor, evento de canasta una vez', () => {
    let w = at(700, 350)
    const events: { type: string }[] = []
    const run = (inp: Partial<PlayerInput>, local?: 'host' | 'guest') => {
      w = step(w, { host: { ...idle, ...inp }, guest: idle }, DT, { events: events as never, local })
    }
    for (let i = 0; i < 20; i++) run({ shoot: true, mx: 1 })
    expect(w.players.host.state).toBe('shooting')
    expect(w.players.host.vx).toBe(0)
    expect(w.players.host.meterMs).toBeGreaterThan(300)
    // aguja a GREEN_CENTER: 0.8·600 ms = 480 ms manteniendo
    while (w.players.host.meterMs < 480 - 8) run({ shoot: true })
    run({})
    expect(w.shot).not.toBeNull()
    expect(w.shot?.make).toBe(true)
    expect(w.shot?.n).toBe(1)
    expect(w.players.host.state).toBe('free')
    for (let i = 0; i < 300; i++) run({})
    expect(w.shot).toBeNull()
    expect(events.filter((e) => e.type === 'basket')).toHaveLength(1)
    expect(w.score.host).toBe(2)
  })
  it('nadie toca el balón en el aire (rival pegado al tirador)', () => {
    let w = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    w.players.guest = { ...w.players.guest, x: 640, y: 350 }
    w = step(w, { host: idle, guest: idle }, DT)
    expect(w.owner).toBe('host')
    expect(w.shot).not.toBeNull()
  })
  it('tapón: Q cerca del tirador a tiempo anula el tiro, sin puntos', () => {
    let w = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    w.players.guest = { ...w.players.guest, x: 600 + BLOCK_REACH - 10, y: 350 }
    const events: unknown[] = []
    w = step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT, { events: events as never })
    expect(w.shot).toBeNull()
    expect(w.owner).toBeNull()
    for (let i = 0; i < 300; i++) w = step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT, { events: events as never })
    expect(events).toEqual([{ type: 'block', by: 'guest', n: 1 }])
    expect(w.score.host).toBe(0)
  })
  it('tapón lejos o tarde no anula', () => {
    const far = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    far.players.guest = { ...far.players.guest, x: 600 + BLOCK_REACH + 20, y: 350 }
    expect(step(far, { host: idle, guest: { ...idle, steal: 1 } }, DT).shot).not.toBeNull()
    const late = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    late.players.guest = { ...late.players.guest, x: 640, y: 350 }
    late.shot!.t = 500
    expect(step(late, { host: idle, guest: { ...idle, steal: 1 } }, DT).shot).not.toBeNull()
  })
  it('con el tapón recuperado por el defensor, este debe sacar', () => {
    let w = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
    w.players.guest = { ...w.players.guest, x: 640, y: 350 }
    w = step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT)
    w.ball = { ...w.ball, x: w.players.guest.x, y: w.players.guest.y, vx: 0, vy: 0 }
    w = step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT)
    expect(w.owner).toBe('guest')
    expect(w.mustClear).toBe('guest')
  })
})

describe('tapón a la carga y pulsación nueva', () => {
  const press = { ...idle, steal: 1 }
  function charging(): World {
    let w = at(600, 350)
    w.players.guest = { ...w.players.guest, x: 600 + BLOCK_REACH - 10, y: 350 }
    for (let i = 0; i < 10; i++) w = step(w, { host: { ...idle, shoot: true }, guest: idle }, DT)
    expect(w.players.host.state).toBe('shooting')
    return w
  }
  it('Q contra el que carga el tiro tapona: balón suelto, carga cancelada, no es robo', () => {
    let w = charging()
    w = step(w, { host: { ...idle, shoot: true }, guest: press }, DT)
    expect(w.owner).toBeNull()
    expect(w.lastTouch).toBe('host')
    expect(w.players.host.state).toBe('free')
    expect(w.players.host.meterMs).toBe(0)
    expect(w.ball.vx).toBeLessThan(0) // se aleja del aro
    expect(w.shot).toBeNull()
  })
  it('Q lejos del que carga no tapona', () => {
    let w = charging()
    w.players.guest = { ...w.players.guest, x: 600 + BLOCK_REACH + 40, y: 350 }
    w = step(w, { host: { ...idle, shoot: true }, guest: press }, DT)
    expect(w.players.host.state).toBe('shooting')
  })
  it('tapón en vuelo dentro de la ventana sí, pasada la ventana no', () => {
    const mk = (t: number) => {
      const w = releaseShot(at(600, 350), 'host', GREEN_CENTER, 1, 1)
      w.players.guest = { ...w.players.guest, x: 640, y: 350 }
      w.shot!.t = t
      return step(w, { host: idle, guest: press }, DT)
    }
    expect(mk(300).shot).toBeNull()
    expect(mk(300).owner).toBeNull()
    expect(mk(400).shot).not.toBeNull()
  })
  it('mantener shoot al recuperar el balón no empieza a cargar; hace falta pulsar de nuevo', () => {
    let w = at(600, 350)
    w.owner = null
    w.lastTouch = 'host' // rebote ofensivo: sin obligación de sacar
    w.ball = { x: 600 + 20, y: 350, z: 0, vx: 0, vy: 0, vz: 0 }
    const held = { ...idle, shoot: true }
    for (let i = 0; i < 30; i++) w = step(w, { host: held, guest: idle }, DT)
    expect(w.owner).toBe('host')
    expect(w.players.host.state).toBe('free')
    w = step(w, { host: idle, guest: idle }, DT)
    w = step(w, { host: held, guest: idle }, DT)
    expect(w.players.host.state).toBe('shooting')
  })
  it('al soltar el botón se rearma la pulsación nueva', () => {
    let w = charging()
    w = step(w, { host: idle, guest: idle }, DT) // suelta
    expect(w.shot).not.toBeNull()
    expect(w.shootHeld.host).toBe(false)
  })
})
