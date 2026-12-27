import { describe, expect, it } from 'vitest'
import {
  CHECK,
  DUNK_DIST,
  FAKE_CD_MS,
  FAKE_MS,
  FAKE_STATE_MS,
  LAYUP_DIST,
  NO_TOUCH_MS,
  RIM,
  SHOT_FULL_MS,
  SHOT_IDEAL_MS,
  STUN_MS,
  TICK_HZ,
} from '../../../src/games/basketball/config'
import { type PlayerInput, type World, initialWorld, step } from '../../../src/games/basketball/physics'
import {
  BLOCK_REACH,
  advanceShot,
  blockShot,
  defense,
  driveKind,
  greenWindow,
  releaseDrive,
  releaseShot,
  shotRoll,
  shotSeed,
  shotTiming,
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

/** Primera semilla cuyo sorteo cumple `pred`. */
function seedWhere(pred: (roll: number) => boolean): number {
  for (let s = 0; s < 100_000; s++) if (pred(shotRoll(s))) return s
  throw new Error('sin semilla')
}
const HIGH = seedWhere((r) => r > 0.99)
const LOW = seedWhere((r) => r < 0.01)

/** Anfitrión a `d` u del aro (a su izquierda); con el invitado a `rd` u, `deg` grados respecto de la línea al aro. */
function guarded(d: number, rd?: number, deg = 0): World {
  const w = at(RIM.x - d, RIM.y)
  if (rd !== undefined) {
    const a = (deg * Math.PI) / 180
    w.players.guest = { ...w.players.guest, x: RIM.x - d + rd * Math.cos(a), y: RIM.y + rd * Math.sin(a) }
  }
  return w
}

describe('tiro por tiempo: ventana verde', () => {
  it('semiventana según la distancia', () => {
    for (const [d, hw] of [[100, 70], [249, 70], [250, 50], [419, 50], [420, 38], [480, 38], [481, 26], [700, 26]]) {
      expect(greenWindow(d, 0, false)).toBeCloseTo(hw, 9)
    }
  })
  it('se encoge con la defensa (1 − 0,6·d) y si se tiraba en movimiento (0,8)', () => {
    expect(greenWindow(100, 1, false)).toBeCloseTo(70 * 0.4, 9)
    expect(greenWindow(100, 0.5, false)).toBeCloseTo(70 * 0.7, 9)
    expect(greenWindow(100, 0, true)).toBeCloseTo(56, 9)
    expect(greenWindow(300, 1, true)).toBeCloseTo(50 * 0.4 * 0.8, 9)
  })
  it('defensa: 1 a ≤ 50 u, 0 a ≥ 110 u, lineal y solo a ±60° de la línea al aro', () => {
    expect(defense(guarded(300, 44), 'host')).toBe(1)
    expect(defense(guarded(300, 50), 'host')).toBe(1)
    expect(defense(guarded(300, 80), 'host')).toBeCloseTo(0.5, 9)
    expect(defense(guarded(300, 110), 'host')).toBe(0)
    expect(defense(guarded(300, 200), 'host')).toBe(0)
    expect(defense(guarded(300, 80, 59), 'host')).toBeCloseTo(0.5, 9)
    expect(defense(guarded(300, 80, 61), 'host')).toBe(0)
    expect(defense(guarded(300, 44, 180), 'host')).toBe(0)
  })
  it('los cinco resultados', () => {
    const t = (ms: number) => shotTiming(ms, 50)
    expect(t(SHOT_IDEAL_MS)).toBe('green')
    expect(t(SHOT_IDEAL_MS - 50)).toBe('green')
    expect(t(SHOT_IDEAL_MS + 50)).toBe('green')
    expect(t(SHOT_IDEAL_MS - 51)).toBe('early')
    expect(t(SHOT_IDEAL_MS - 120)).toBe('early')
    expect(t(SHOT_IDEAL_MS - 121)).toBe('veryEarly')
    expect(t(SHOT_IDEAL_MS + 51)).toBe('late')
    expect(t(SHOT_IDEAL_MS + 120)).toBe('late')
    expect(t(SHOT_IDEAL_MS + 121)).toBe('veryLate')
    expect(t(SHOT_FULL_MS)).toBe('veryLate')
  })
  it('en verde entra siempre, aunque esté muy defendido; el tiro lleva timing, contest y kind', () => {
    const w = releaseShot(guarded(300, 44), 'host', SHOT_IDEAL_MS, 1, HIGH)
    expect(w.shot).toMatchObject({ make: true, timing: 'green', contest: 1, kind: 'jump' })
  })
  it('un poco fuera: 0,45·(1 − 0,7·defensa); muy fuera: 0,08; lo decide la seed', () => {
    const make = (ms: number, seed: number, rd?: number) => releaseShot(guarded(300, rd), 'host', ms, 1, seed).shot!.make
    const near = SHOT_IDEAL_MS + 80
    expect(make(near, seedWhere((r) => r > 0.4 && r < 0.45))).toBe(true)
    expect(make(near, seedWhere((r) => r > 0.45 && r < 0.5))).toBe(false)
    // Defensa 1 → 0,135.
    expect(make(near, seedWhere((r) => r > 0.12 && r < 0.135), 44)).toBe(true)
    expect(make(near, seedWhere((r) => r > 0.135 && r < 0.15), 44)).toBe(false)
    expect(make(200, seedWhere((r) => r > 0.07 && r < 0.08))).toBe(true)
    expect(make(200, seedWhere((r) => r > 0.08 && r < 0.09))).toBe(false)
    expect(make(SHOT_FULL_MS, HIGH)).toBe(false)
    expect(make(SHOT_FULL_MS, LOW)).toBe(true)
  })
  it('moverse al empezar estrecha la ventana', () => {
    const ms = SHOT_IDEAL_MS + 45 // ventana de 50 parado, 40 en movimiento
    const still = guarded(300)
    const moving = guarded(300)
    moving.players.host = { ...moving.players.host, moving: true }
    expect(releaseShot(still, 'host', ms, 1, HIGH).shot?.timing).toBe('green')
    expect(releaseShot(moving, 'host', ms, 1, HIGH).shot?.timing).toBe('late')
  })
})

describe('bandeja y mate', () => {
  /** A `d` u del aro, moviéndose a `v` u/s hacia él. */
  function driving(d: number, v = 240, rd?: number, deg = 0): World {
    const w = guarded(d, rd, deg)
    w.players.host = { ...w.players.host, vx: v, vy: 0 }
    return w
  }
  it('umbrales: < 130 u y > 120 u/s hacia el aro; mate a < 70 u sin rival a < 60 u', () => {
    expect(LAYUP_DIST).toBe(130)
    expect(DUNK_DIST).toBe(70)
    expect(driveKind(driving(129), 'host')).toBe('layup')
    expect(driveKind(driving(130), 'host')).toBeNull()
    expect(driveKind(driving(100, 121), 'host')).toBe('layup')
    expect(driveKind(driving(100, 120), 'host')).toBeNull()
    expect(driveKind(driving(100, -240), 'host')).toBeNull()
    expect(driveKind(driving(70), 'host')).toBe('layup')
    expect(driveKind(driving(69), 'host')).toBe('dunk')
    expect(driveKind(driving(69, 240, 59, 180), 'host')).toBe('layup')
    expect(driveKind(driving(69, 240, 61, 180), 'host')).toBe('dunk')
  })
  it('sin defensa entra siempre y vale 2: bandeja 380 ms, mate 300 ms', () => {
    const lay = releaseDrive(driving(100), 'host', 'layup', 1, HIGH)
    expect(lay.shot).toMatchObject({ kind: 'layup', T: 380, make: true, points: 2 })
    const dunk = releaseDrive(driving(50), 'host', 'dunk', 1, HIGH)
    expect(dunk.shot).toMatchObject({ kind: 'dunk', T: 300, make: true, points: 2 })
    expect(fly(lay).world.score.host).toBe(2)
    expect(fly(dunk).world.score.host).toBe(2)
  })
  it('bandeja defendida (rival < 90 u entre el tirador y el aro): 0,55 según la seed', () => {
    const make = (seed: number, deg: number, rd = 80) => releaseDrive(driving(110, 240, rd, deg), 'host', 'layup', 1, seed).shot!.make
    const under = seedWhere((r) => r > 0.54 && r < 0.55)
    const over = seedWhere((r) => r > 0.55 && r < 0.56)
    expect(make(under, 0)).toBe(true)
    expect(make(over, 0)).toBe(false)
    expect(make(HIGH, 180)).toBe(true) // a su espalda
    expect(make(HIGH, 0, 91)).toBe(true) // fuera de alcance
    expect(make(under, 0)).toBe(make(under, 0))
  })
  it('pulsar tirar entrando lanza en el acto, sin pasar por shooting', () => {
    let w = driving(110)
    w = step(w, { host: { ...idle, mx: 1, shoot: true }, guest: idle }, DT)
    expect(w.shot?.kind).toBe('layup')
    expect(w.players.host.state).toBe('free')
    expect(w.shots).toBe(1)
  })
  const tryBlock = (w: World, t: number) => {
    w.shot!.t = t
    w.players.guest = { ...w.players.guest, x: w.players.host.x, y: w.players.host.y + 50 }
    return step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT)
  }
  it('la bandeja se tapona solo en la primera mitad del vuelo; el mate, nunca', () => {
    expect(tryBlock(releaseDrive(driving(100), 'host', 'layup', 1, 1), 150).shot).toBeNull()
    expect(tryBlock(releaseDrive(driving(100), 'host', 'layup', 1, 1), 195).shot).not.toBeNull()
    expect(tryBlock(releaseDrive(driving(50), 'host', 'dunk', 1, 1), 0).shot).not.toBeNull()
  })
})

describe('finta y salida automática', () => {
  const held = { ...idle, shoot: true }
  /** Mantiene «Tirar» `ticks` ticks después del de la pulsación y suelta. */
  function press(w: World, ticks: number): World {
    for (let i = 0; i <= ticks; i++) w = step(w, { host: held, guest: idle }, DT)
    return step(w, { host: idle, guest: idle }, DT)
  }
  const ticks = (ms: number) => Math.round(ms / (DT * 1000))

  it('soltar antes de 120 ms no lanza: finta de 220 ms y después se mueve', () => {
    expect(FAKE_MS).toBe(120)
    let w = press(guarded(300), ticks(100))
    expect(w.shot).toBeNull()
    expect(w.players.host.state).toBe('fake')
    expect(w.players.host.meterMs).toBe(0)
    expect(w.owner).toBe('host')
    const x = w.players.host.x
    for (let i = 0; i < ticks(FAKE_STATE_MS) - 2; i++) w = step(w, { host: { ...idle, mx: -1 }, guest: idle }, DT)
    expect(w.players.host.state).toBe('fake')
    expect(w.players.host.x).toBe(x)
    for (let i = 0; i < 10; i++) w = step(w, { host: { ...idle, mx: -1 }, guest: idle }, DT)
    expect(w.players.host.state).toBe('free')
    expect(w.players.host.x).toBeLessThan(x)
  })
  it('pasados 120 ms ya es un tiro', () => {
    expect(press(guarded(300), ticks(FAKE_MS) + 1).shot?.kind).toBe('jump')
  })
  it('recarga de 900 ms: un toque corto en ese tiempo no finta ni lanza', () => {
    let w = press(guarded(300), 3)
    for (let i = 0; i < ticks(FAKE_STATE_MS) + 2; i++) w = step(w, { host: idle, guest: idle }, DT)
    w = press(w, 3)
    expect(w.players.host.state).toBe('free')
    expect(w.shot).toBeNull()
    for (let i = 0; i < ticks(FAKE_CD_MS); i++) w = step(w, { host: idle, guest: idle }, DT)
    expect(press(w, 3).players.host.state).toBe('fake')
  })
  it('robar o taponar durante la finta descoloca al que lo intenta', () => {
    let w = press(guarded(300, 60), 3)
    w = step(w, { host: idle, guest: { ...idle, steal: 1 } }, DT)
    expect(w.owner).toBe('host')
    expect(w.players.guest.state).toBe('stunned')
    expect(w.players.guest.stateMs).toBeGreaterThan(STUN_MS - 40)
  })
  it('sin soltar, sale solo a los 950 ms: «Muy tarde»', () => {
    let w = guarded(300)
    let n = 0
    while (!w.shot && n < 100) {
      w = step(w, { host: held, guest: idle }, DT)
      n++
    }
    expect(w.shot?.timing).toBe('veryLate')
    expect((n - 1) * DT * 1000).toBeGreaterThanOrEqual(SHOT_FULL_MS - 1)
    expect((n - 1) * DT * 1000).toBeLessThan(SHOT_FULL_MS + 20)
    expect(w.players.host.state).toBe('free')
  })
  it('misma decisión en los dos lados: con la misma seed y el mismo mundo, el mismo tiro', () => {
    const a = releaseShot(guarded(300, 80), 'host', 700, 3, 1234)
    const b = releaseShot(guarded(300, 80), 'host', 700, 3, 1234)
    expect(a.shot).toEqual(b.shot)
    expect(fly(a).world).toEqual(fly(b).world)
  })
})

describe('tiro', () => {
  it('en el centro de la franja entra: 2 dentro de la línea, 3 fuera, saca el rival', () => {
    for (const [x, pts] of [[700, 2], [400, 3]] as const) {
      const w = releaseShot(at(x, 350), 'host', SHOT_IDEAL_MS, 1, 7)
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
    const r = fly(releaseShot(at(600, 350), 'host', 200, 1, HIGH))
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
    const other = seedWhere((r) => r > 0.5 && r < 0.6)
    const a = fly(releaseShot(at(600, 350), 'host', 200, 1, HIGH)).world.ball
    const b = fly(releaseShot(at(600, 350), 'host', 200, 2, HIGH)).world.ball
    const c = fly(releaseShot(at(600, 350), 'host', 200, 3, other)).world.ball
    expect(a).toEqual(b)
    expect(c.vx !== a.vx || c.vy !== a.vy).toBe(true)
  })
  it('el balón sube en arco hasta ~200 y vuelve', () => {
    let w = releaseShot(at(400, 350), 'host', SHOT_IDEAL_MS, 1, 1)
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
    const r = fly(releaseShot(w, 'host', SHOT_IDEAL_MS, 1, 1))
    expect(r.world.score.host).toBe(22)
    expect(r.world.over).toBe('host')
  })
  it('canasta de oro: la siguiente canasta gana', () => {
    const w = at(700, 350)
    w.golden = true
    w.score = { host: 5, guest: 5 }
    expect(fly(releaseShot(w, 'host', SHOT_IDEAL_MS, 1, 1)).world.over).toBe('host')
  })
  it('blockShot: balón suelto alejándose del aro y sin tiro', () => {
    let w = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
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
    while (w.players.host.meterMs < SHOT_IDEAL_MS - 8) run({ shoot: true })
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
    let w = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
    w.players.guest = { ...w.players.guest, x: 640, y: 350 }
    w = step(w, { host: idle, guest: idle }, DT)
    expect(w.owner).toBe('host')
    expect(w.shot).not.toBeNull()
  })
  it('tapón: Q cerca del tirador a tiempo anula el tiro, sin puntos', () => {
    let w = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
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
    const far = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
    far.players.guest = { ...far.players.guest, x: 600 + BLOCK_REACH + 20, y: 350 }
    expect(step(far, { host: idle, guest: { ...idle, steal: 1 } }, DT).shot).not.toBeNull()
    const late = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
    late.players.guest = { ...late.players.guest, x: 640, y: 350 }
    late.shot!.t = 500
    expect(step(late, { host: idle, guest: { ...idle, steal: 1 } }, DT).shot).not.toBeNull()
  })
  it('con el tapón recuperado por el defensor, este debe sacar', () => {
    let w = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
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
      const w = releaseShot(at(600, 350), 'host', SHOT_IDEAL_MS, 1, 1)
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
