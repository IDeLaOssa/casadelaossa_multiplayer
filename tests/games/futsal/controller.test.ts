import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, InputAction, InputSource, MatchResult, MatchSession } from '../../../src/core/contracts'
import { BALL_R, FIELD_H, FIELD_W, MATCH_MS, PLAYER_R, TICK_HZ } from '../../../src/games/futsal/config'
import { createInputReader, startFutsal, type FsView } from '../../../src/games/futsal/controller'
import { initialWorld, type Side, type Vec, type World } from '../../../src/games/futsal/physics'
import { createLocalSession } from '../../../src/games/local-session'
import { worldDirToScreen, worldToScreen } from '../../../src/games/futsal/screen'
import { screenToWorld } from '../../../src/games/futsal/screen'
import type { PlayerInput } from '../../../src/games/futsal/types'

const TICK = 1000 / TICK_HZ
const GAME: GameModule = { id: 'futsal', name: 'Fútbol sala', mode: 'realtime', mount: () => ({ destroy() {} }) }

/** Reloj falso: `advance` dispara los intervalos en orden. */
function fakeClock() {
  let t = 0
  let ids = 0
  const timers = new Map<number, { ms: number; fn: () => void; due: number }>()
  const every = (ms: number, fn: () => void) => {
    const id = ++ids
    timers.set(id, { ms, fn, due: t + ms })
    return () => void timers.delete(id)
  }
  return {
    now: () => t,
    every,
    after(ms: number, fn: () => void) {
      const cancel = every(ms, () => {
        cancel()
        fn()
      })
    },
    advance(ms: number) {
      const end = t + ms
      for (;;) {
        let next: { ms: number; fn: () => void; due: number } | null = null
        for (const tm of timers.values()) if (tm.due <= end && (!next || tm.due < next.due)) next = tm
        if (!next) break
        t = next.due
        next.due += next.ms
        next.fn()
      }
      t = end
    },
    pending: () => timers.size,
  }
}
type Clock = ReturnType<typeof fakeClock>

type SideSetup = {
  session: MatchSession
  keys: Partial<Record<InputAction, number>>
  sent: unknown[]
  sentAt: number[]
  views: FsView[]
  times: number[]
  finish: ReturnType<typeof vi.fn<(r: MatchResult) => void>>
  drop?: (d: unknown) => boolean
  last(): FsView
}

/** Par de lados sobre una sesión local síncrona; con `latency`, cada mensaje llega `latency` ms después. */
function setup(transport: 'p2p' | 'relay' = 'p2p', net: { clock?: Clock; latency?: number; options?: Record<string, string> } = {}) {
  const pair = createLocalSession(GAME, { sync: true, options: net.options })
  const wrap = (base: MatchSession): SideSetup => {
    const s = {} as SideSetup
    s.keys = {}
    s.sent = []
    s.sentAt = []
    s.views = []
    s.times = []
    s.finish = vi.fn(base.finish)
    s.session = {
      ...base,
      input: { get: (a: InputAction) => s.keys[a] ?? 0, destroy() {} },
      net: {
        ...base.net,
        send: (d: unknown) => {
          s.sent.push(d)
          s.sentAt.push(net.clock?.now() ?? 0)
          if (s.drop?.(d)) return
          if (net.clock && net.latency) net.clock.after(net.latency, () => base.net.send(d))
          else base.net.send(d)
        },
        transport: () => transport,
      },
      finish: s.finish,
    }
    s.last = () => s.views[s.views.length - 1]
    return s
  }
  return { pair, host: wrap(pair.host), guest: wrap(pair.guest) }
}

function start(s: SideSetup, clock: Clock, world?: World, { ready = true } = {}) {
  const c = startFutsal(
    s.session,
    (v) => {
      s.views.push(structuredClone(v))
      s.times.push(clock.now())
    },
    clock,
    world ? { world } : undefined,
  )
  if (ready) c.ready()
  return c
}

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.restoreAllMocks())

const SCORE_KEY = 'fs-score:local-futsal'
const LIVE_KEY = 'fs-live:local-futsal'

type Msg = Record<string, any>
const ofType = (msgs: unknown[], t: string) => msgs.filter((m) => (m as { t: string }).t === t) as Msg[]
const sts = (s: SideSetup) => ofType(s.sent, 'st')
const viewAt = (s: SideSetup, t: number) => {
  let i = s.times.length - 1
  while (i > 0 && s.times[i] > t + 1e-6) i--
  return s.views[i]
}
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
const HI = { t: 'hi', ts: 0 }

/** Mundo sin pausa; `f` coloca jugadores y balón. */
function liveWorld(f: (w: World) => void = () => {}): World {
  const w = initialWorld()
  w.pauseMs = 0
  f(w)
  return w
}
function place(w: World, side: Side, x: number, y: number, extra: Partial<World['players']['host']> = {}) {
  w.players[side] = { ...w.players[side], x, y, vx: 0, vy: 0, ...extra }
}
/** Pulsa una tecla durante un par de ticks. */
function tap(s: SideSetup, clock: Clock, a: InputAction) {
  s.keys[a] = 1
  clock.advance(2 * TICK)
  s.keys[a] = 0
}

/** st del invitado tal como viaja por la red. */
const guestPl = { x: 300, y: 250, vx: 0, vy: 0, fx: 0, fy: 1, state: 'free', stateMs: 0, charge: 0, dribbleCd: 0, stealCd: 0 }
const guestSt = (seq: number, extra: Msg = {}) => ({ t: 'st', seq, pl: guestPl, kx: 300, hseq: 0, own: 'host', ko: 0, ...extra })

describe('createInputReader', () => {
  describe('apuntado', () => {
    const ptr = (keys: Partial<Record<InputAction, number>>, has: boolean): InputSource => ({
      get: (a) => keys[a] ?? 0,
      hasPointer: () => has,
      destroy() {},
    })
    const spot = { aimX: 300, aimY: 100 }

    it('sin puntero, aim es null', () => {
      expect(createInputReader(ptr(spot, false), 'host')().aim).toBeNull()
    })

    it('anfitrión: aimX/aimY de pantalla se pasan al mundo', () => {
      expect(createInputReader(ptr(spot, true), 'host')().aim).toEqual(screenToWorld({ x: 300, y: 100 }, 'host'))
    })

    it('invitado: se respeta el giro de 180° de la pantalla', () => {
      const a = createInputReader(ptr(spot, true), 'guest')().aim
      expect(a).toEqual(screenToWorld({ x: 300, y: 100 }, 'guest'))
      expect(a).not.toEqual(screenToWorld({ x: 300, y: 100 }, 'host'))
    })

    it('una fuente sin hasPointer no apunta; aimX/aimY inválidos dan null', () => {
      const noMethod: InputSource = { get: (a) => (spot as Record<string, number>)[a] ?? 0, destroy() {} }
      expect(createInputReader(noMethod, 'host')().aim).toBeNull()
      expect(createInputReader(ptr({ aimX: NaN, aimY: 3 }, true), 'host')().aim).toBeNull()
    })
  })

  const src = (keys: Partial<Record<InputAction, number>>): InputSource => ({ get: (a) => keys[a] ?? 0, destroy() {} })

  it('lee ejes y chute; regate y robo cuentan flancos de subida', () => {
    const keys: Partial<Record<InputAction, number>> = { moveX: 0.5, moveY: -1 }
    const read = createInputReader(src(keys), 'host')
    // Anfitrión: derecha en pantalla = −y en el mundo; abajo en pantalla = +x.
    expect(read()).toEqual({ mx: -1, my: -0.5, shoot: false, dribble: 0, steal: 0, aim: null })
    keys.dribble = 1
    keys.action1 = 1
    expect(read()).toMatchObject({ shoot: true, dribble: 1, steal: 0 })
    expect(read()).toMatchObject({ dribble: 1 }) // mantenido: no cuenta otra vez
    keys.dribble = 0
    keys.steal = 1
    expect(read()).toMatchObject({ dribble: 1, steal: 1 })
    keys.steal = 0
    read()
    keys.dribble = 1
    expect(read()).toMatchObject({ dribble: 2, steal: 1 })
  })

  it.each(['host', 'guest'] as const)('%s: «derecha» acerca a la portería rival y «arriba» sube en pantalla', (side) => {
    const rivalGoalY = side === 'host' ? 0 : FIELD_H
    const p = { x: 300, y: 500 }
    const step = (i: PlayerInput) => ({ x: p.x + i.mx * 10, y: p.y + i.my * 10 })
    const right = step(createInputReader(src({ moveX: 1 }), side)())
    expect(Math.abs(right.y - rivalGoalY)).toBeLessThan(Math.abs(p.y - rivalGoalY))
    expect(worldToScreen(right, side).x).toBeGreaterThan(worldToScreen(p, side).x)
    expect(worldToScreen(right, side).y).toBeCloseTo(worldToScreen(p, side).y)
    const up = step(createInputReader(src({ moveY: -1 }), side)())
    expect(worldToScreen(up, side).y).toBeLessThan(worldToScreen(p, side).y)
    expect(worldToScreen(up, side).x).toBeCloseTo(worldToScreen(p, side).x)
  })

  it('sin entrada los ejes son 0 (no −0)', () => {
    for (const side of ['host', 'guest'] as const) {
      const r = createInputReader(src({}), side)()
      expect(Object.is(r.mx, 0) && Object.is(r.my, 0)).toBe(true)
    }
  })
})

describe('startFutsal: envío y arranque', () => {
  it.each([
    ['p2p', 2],
    ['relay', 4],
  ] as const)('con %s cada lado manda un st cada %i ticks', (transport, every) => {
    const clock = fakeClock()
    const { pair, host } = setup(transport)
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(TICK * 24 + 1)
    expect(sts(host)).toHaveLength(24 / every)
    expect(host.last()).toMatchObject({ mySide: 'host', transport, waiting: false })
  })

  it('ningún lado manda nada antes de ready(), y se espera hasta oír al rival', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h = start(host, clock, undefined, { ready: false })
    start(guest, clock, undefined, { ready: false })
    clock.advance(1000)
    expect(host.sent).toHaveLength(0)
    expect(guest.sent).toHaveLength(0)
    expect(host.last().waiting).toBe(true)
    h.ready()
    clock.advance(100)
    expect(host.sent.length).toBeGreaterThan(0)
    expect(host.last().waiting).toBe(true) // el invitado no está listo
  })

  it('sin mensajes del rival durante 3000 ms espera y no avanza', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(1000)
    const t = host.last().world.tick
    expect(t).toBeGreaterThan(0)
    clock.advance(3000)
    expect(host.last().waiting).toBe(true)
    const t2 = host.last().world.tick
    clock.advance(500)
    expect(host.last().world.tick).toBe(t2)
  })

  it('mide la ida y vuelta (rttMs) con hi/ho', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: 100 })
    start(host, clock)
    start(guest, clock)
    expect(host.last()?.rttMs ?? null).toBeNull()
    clock.advance(1100)
    expect(host.last().rttMs).toBeCloseTo(200, 0)
    expect(guest.last().rttMs).toBeCloseTo(200, 0)
  })

  it('los dos ven el campo horizontal: pulsar «derecha» les acerca a la portería rival', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    const g0 = initialWorld().players.guest.y
    const h0 = initialWorld().players.host.y
    guest.keys.moveX = 1
    host.keys.moveX = 1
    clock.advance(500)
    expect(guest.last().world.players.guest.y).toBeGreaterThan(g0 + 50)
    expect(host.last().world.players.host.y).toBeLessThan(h0 - 50)
    // Y cada uno ve al otro moverse.
    expect(host.last().world.players.guest.y).toBeGreaterThan(g0 + 30)
  })

  it("keeper: 'dificil' llega a los dos porteros", () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { options: { keeper: 'dificil' } })
    start(host, clock)
    start(guest, clock)
    clock.advance(200)
    expect(host.last().world.keeperLevel).toBe('dificil')
    expect(guest.last().world.keeperLevel).toBe('dificil')
  })

  it('una opción de portero desconocida usa el nivel normal', () => {
    const clock = fakeClock()
    const { host } = setup('p2p', { options: { keeper: 'imposible' } })
    start(host, clock)
    expect(host.last()?.world.keeperLevel ?? 'normal').toBe('normal')
    clock.advance(100)
    expect(host.last().world.keeperLevel).toBe('normal')
  })

  it('una pulsación mantenida desde antes de arrancar no dispara la acción en el primer tick', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    host.keys.steal = 1
    start(host, clock, liveWorld((w) => (w.owner = 'guest')))
    pair.inject('guest', HI)
    clock.advance(200)
    expect(host.last().world.players.host.state).toBe('free')
    expect(ofType(host.sent, 'steal')).toHaveLength(0)
  })
})

describe('startFutsal: el balón con lag', () => {
  it.each([
    ['en su mitad (traspaso)', { x: 300, y: 700, vx: 0, vy: -700 }, 300],
    ['en la mitad rival (toque optimista)', { x: 300, y: 900, vx: 0, vy: -600 }, 620],
  ])('con 150 ms de lag por relé, el invitado toca el balón suelto que viene hacia él %s y en su vista nunca lo atraviesa', (_n, ball, gy) => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      w.ball = ball
      place(w, 'guest', 300, gy)
      place(w, 'host', 60, 940)
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(3000)
    let minD = Infinity
    for (let i = 0; i < guest.views.length; i++) {
      const v = guest.views[i].world
      minD = Math.min(minD, dist(v.ball, v.players.guest))
      if (i > 0) expect(dist(v.ball, guest.views[i - 1].world.ball)).toBeLessThanOrEqual(40)
    }
    expect(minD).toBeGreaterThanOrEqual(PLAYER_R + BALL_R - 2)
    expect(guest.last().world.owner).toBe('guest')
    expect(host.last().world.owner).toBe('guest')
    expect(sts(guest).at(-1)).toMatchObject({ own: 'guest' })
  })

  /** Invitado solo, con un anfitrión simulado: rtt de 300 ms (latencia 150) y luego el st que se pida. */
  const guestAlone = (w: World) => {
    const clock = fakeClock()
    const { pair, guest } = setup('relay')
    start(guest, clock, w)
    clock.advance(300)
    pair.inject('host', { t: 'ho', ts: 0 })
    clock.advance(TICK)
    let seq = 1
    const hostSt = (extra: Msg) =>
      pair.inject('host', {
        t: 'st', seq: seq++, pl: { ...guestPl, x: 60, y: 940, fy: -1 }, kx: 300, hseq: 0, own: 'host', ko: 0,
        epoch: 'e1', score: { host: 0, guest: 0 }, clock: 100_000, golden: false, pause: 0, over: null, ...extra,
      })
    return { clock, guest, hostSt }
  }

  it('al adelantar por la latencia un balón del dueño que viene rápido, se para en mi jugador y lo toco', () => {
    const { clock, guest, hostSt } = guestAlone(liveWorld((w) => {
      w.ball = { x: 100, y: 900, vx: 0, vy: 0 }
      place(w, 'guest', 300, 620)
      place(w, 'host', 60, 940)
    }))
    expect(guest.last().rttMs).toBe(300)
    const n = guest.views.length
    // 80 u por debajo de mi jugador a 1200 u/s: en 150 ms recorrería ~170 u y lo atravesaría.
    hostSt({ b: { x: 300, y: 700, vx: 0, vy: -1200 } })
    clock.advance(10 * TICK)
    for (const v of guest.views.slice(n)) expect(dist(v.world.ball, v.world.players.guest)).toBeGreaterThanOrEqual(PLAYER_R + BALL_R - 2)
    expect(guest.last().world.owner).toBe('guest')
    // Pide el traspaso, y lo repite (el mismo) mientras el dueño no conteste.
    const grabs = ofType(guest.sent, 'grab')
    expect(grabs.length).toBeGreaterThan(0)
    expect(new Set(grabs.map((g) => g.hseq)).size).toBe(1)
  })

  it('el balón que lleva el rival no se dibuja encima de mi jugador', () => {
    const { clock, guest, hostSt } = guestAlone(liveWorld((w) => {
      w.ball = { x: 100, y: 900, vx: 0, vy: 0 }
      place(w, 'guest', 300, 600)
      place(w, 'host', 60, 940)
    }))
    // El anfitrión lleva el balón y su jugador está justo debajo del mío: el balón llevado
    // (delante de él) caería dentro de mi jugador.
    for (let i = 0; i < 10; i++) {
      hostSt({ pl: { ...guestPl, x: 300, y: 650, fx: 0, fy: -1 }, b: { x: 300, y: 618, vx: 0, vy: 0 }, hold: true })
      clock.advance(4 * TICK)
    }
    const v = guest.last().world
    expect(v.owner).toBe('host')
    expect(dist(v.ball, v.players.guest)).toBeGreaterThanOrEqual(PLAYER_R + BALL_R - 1e-6)
  })

  it('una corrección del dueño se dibuja poco a poco, sin saltos', () => {
    const { clock, guest, hostSt } = guestAlone(liveWorld((w) => {
      w.ball = { x: 100, y: 900, vx: 0, vy: 0 }
      place(w, 'guest', 500, 100)
      place(w, 'host', 60, 940)
    }))
    hostSt({ b: { x: 200, y: 700, vx: 0, vy: 0 } })
    clock.advance(10 * TICK)
    const n = guest.views.length
    hostSt({ b: { x: 300, y: 700, vx: 0, vy: 0 } }) // 100 u más allá de lo que se dibujaba
    clock.advance(40 * TICK)
    const vs = guest.views.slice(n - 1)
    for (let i = 1; i < vs.length; i++) expect(dist(vs[i].world.ball, vs[i - 1].world.ball)).toBeLessThanOrEqual(40)
    expect(vs.at(-1)!.world.ball.x).toBeCloseTo(300, 0)
  })

  it('grab rechazado (el anfitrión tocó antes): la vista del invitado vuelve sin saltos', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      w.ball = { x: 300, y: 900, vx: 0, vy: -600 }
      place(w, 'host', 300, 700)
      place(w, 'guest', 300, 650)
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(3000)
    // El invitado lo tocó en su vista y pidió el traspaso…
    expect(ofType(guest.sent, 'grab').length).toBeGreaterThan(0)
    expect(guest.views.some((v) => v.world.owner === 'guest')).toBe(true)
    // …pero el anfitrión ya lo llevaba: lo rechaza y los dos lo ven en el anfitrión.
    expect(sts(host).some((m) => m.hseq >= 1 && m.own === 'host' && m.hold === true)).toBe(true)
    expect(host.last().world.owner).toBe('host')
    expect(guest.last().world.owner).toBe('host')
    for (let i = 1; i < guest.views.length; i++) {
      expect(dist(guest.views[i].world.ball, guest.views[i - 1].world.ball)).toBeLessThanOrEqual(40)
    }
  })

  it('con 150 ms de lag, un chute a carga máxima del anfitrión que el invitado toca en la mitad rival se le da a él y no lo atraviesa', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      place(w, 'host', 150, 900, { fx: 0, fy: -1 })
      w.owner = 'host'
      w.ball = { x: 150, y: 900 - 34, vx: 0, vy: 0 }
      place(w, 'guest', 150, 640)
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(2000)
    host.keys.action1 = 1
    clock.advance(1000 + 2 * TICK)
    host.keys.action1 = 0
    const n = guest.views.length
    clock.advance(3000)
    for (const v of guest.views.slice(n)) {
      const { ball, players, owner } = v.world
      // Nunca se ve el balón por detrás del invitado (más arriba en coordenadas del mundo) sin llevarlo él.
      if (owner !== 'guest') expect(ball.y).toBeGreaterThan(players.guest.y)
      expect(dist(ball, players.guest)).toBeGreaterThanOrEqual(PLAYER_R + BALL_R - 2)
    }
    expect(guest.last().world.owner).toBe('guest')
    expect(host.last().world.owner).toBe('guest')
  })

  it('traspaso perdido: se repite hasta confirmarse', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: 20 })
    let dropped = 0
    host.drop = (d) => {
      const m = d as Msg
      if (m.t === 'st' && m.hseq === 1 && dropped === 0) {
        dropped++
        return true
      }
      return false
    }
    const w = liveWorld((w) => {
      w.ball = { x: 250, y: 600, vx: 200, vy: -400 }
      place(w, 'guest', 60, 60)
      place(w, 'host', 560, 940)
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(1500)
    expect(dropped).toBe(1)
    const repeats = sts(host).filter((m) => m.hseq === 1 && m.b)
    expect(repeats.length).toBeGreaterThanOrEqual(2)
    expect(repeats[1].b).toEqual(repeats[0].b)
    expect(repeats[0].age).toBe(0)
    expect(repeats[1].age).toBeGreaterThan(0)
    const took = sts(guest).find((m) => m.hseq === 1)!
    expect(took).toMatchObject({ own: 'guest' })
    expect(took.b).toBeDefined()
    const t = guest.sentAt[guest.sent.indexOf(took)]
    expect(dist(viewAt(guest, t).world.ball, viewAt(host, t).world.ball)).toBeLessThan(15)
    const ackAt = t + 20
    host.sent.forEach((m, k) => {
      const s = m as Msg
      if (s.t === 'st' && s.hseq === 1 && host.sentAt[k] > ackAt) expect(s.b).toBeUndefined()
    })
  })
})

describe('startFutsal: toques disputados y goles con grab pendiente', () => {
  /** Anfitrión solo, con un invitado simulado: rtt de 300 ms (latencia 150). */
  const hostAlone = (w: World) => {
    const clock = fakeClock()
    const { pair, host } = setup('relay')
    start(host, clock, w)
    clock.advance(300)
    pair.inject('guest', { t: 'ho', ts: 0 })
    let seq = 1
    const guestSt2 = (extra: Msg = {}) => pair.inject('guest', guestSt(seq++, { pl: { ...guestPl, x: 300, y: 740, fy: 1 }, ...extra }))
    return { clock, host, guestSt2, pair }
  }

  /** El balón baja, pasa por donde el anfitrión ve al invitado y llega al anfitrión; devuelve el instante del toque. */
  const touchByHost = (lateMs: number) => {
    const { clock, host, guestSt2, pair } = hostAlone(liveWorld((w) => {
      w.ball = { x: 300, y: 690, vx: 0, vy: 420 }
      place(w, 'host', 300, 870)
      place(w, 'guest', 300, 740)
    }))
    guestSt2()
    let t = 0
    while (host.last().world.owner !== 'host' && t < 2000) {
      clock.advance(TICK)
      t += TICK
      if (Math.round(t / TICK) % 4 === 0) guestSt2()
    }
    expect(host.last().world.owner).toBe('host')
    clock.advance(lateMs)
    guestSt2()
    pair.inject('guest', { t: 'grab', hseq: 0 })
    clock.advance(TICK)
    return host
  }

  it('un grab del invitado que llega dentro de la latencia tras mi toque gana: él tocó antes', () => {
    const host = touchByHost(50)
    expect(host.last().world.owner).toBe('guest')
    expect(sts(host).at(-1)).toMatchObject({ hseq: 1, own: 'guest', hold: true })
  })

  it('un grab que llega mucho después de mi toque se rechaza', () => {
    const host = touchByHost(400)
    expect(host.last().world.owner).toBe('host')
    expect(sts(host).at(-1)).toMatchObject({ hseq: 1, own: 'host' })
  })

  it('un gol que marco con un grab pendiente cuenta cuando el dueño acepta el grab', () => {
    const w = liveWorld((w) => {
      w.ball = { x: 250, y: 600, vx: 0, vy: 0 }
      place(w, 'guest', 250, 930, { fx: 0, fy: 1 })
      place(w, 'host', 560, 520)
    })
    const clock = fakeClock()
    const { pair, guest } = setup('relay')
    start(guest, clock, w)
    clock.advance(300)
    pair.inject('host', { t: 'ho', ts: 0 })
    let seq = 1
    const hostSt = (extra: Msg) =>
      pair.inject('host', {
        t: 'st', seq: seq++, pl: { ...guestPl, x: 560, y: 520, fy: -1 }, kx: 390, hseq: 0, own: 'host', ko: 0,
        epoch: 'e1', score: { host: 0, guest: 0 }, clock: 100_000, golden: false, pause: 0, over: null, ...extra,
      })
    hostSt({ b: { x: 250, y: 870, vx: 0, vy: 100 } })
    for (let i = 0; i < 20 && guest.last().world.owner !== 'guest'; i++) clock.advance(TICK)
    expect(guest.last().world.owner).toBe('guest')
    expect(ofType(guest.sent, 'grab').length).toBeGreaterThan(0)
    tap(guest, clock, 'action1') // chute flojo a puerta vacía (el portero está en el otro palo)
    clock.advance(20 * TICK)
    // El dueño acepta el grab: el gol que vi pasa a contar.
    hostSt({ hseq: 1, own: 'guest' })
    clock.advance(4 * TICK)
    const goalSt = sts(guest).find((m) => m.g)
    expect(goalSt).toBeDefined()
    expect(goalSt!.g.by).toBe('guest')
    expect(goalSt!.ko).toBe(goalSt!.hseq)
    expect(guest.last().world.score.guest).toBe(1)
  })

  it('un chute del rival a carga máxima con 150 ms de lag se dibuja sin saltos grandes', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      place(w, 'host', 150, 900, { fx: 0, fy: -1 })
      w.owner = 'host'
      w.ball = { x: 150, y: 900 - 34, vx: 0, vy: 0 }
      place(w, 'guest', 450, 300)
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(2000)
    host.keys.action1 = 1
    clock.advance(1000 + 2 * TICK)
    host.keys.action1 = 0
    const n = guest.views.length
    clock.advance(1500)
    let maxJump = 0
    for (let i = n; i < guest.views.length; i++) maxJump = Math.max(maxJump, dist(guest.views[i].world.ball, guest.views[i - 1].world.ball))
    expect(maxJump).toBeLessThanOrEqual(70)
  })
})

describe('startFutsal: regate y robo con 150 ms de lag', () => {
  it('el invitado regatea y el robo del anfitrión falla: el anfitrión queda descolocado', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      w.owner = 'guest'
      place(w, 'guest', 300, 400, { fx: 1, fy: 0 })
      place(w, 'host', 300, 460)
      w.ball = { x: 334, y: 400, vx: 0, vy: 0 }
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(1000)
    tap(guest, clock, 'dribble')
    clock.advance(100 - 2 * TICK)
    tap(host, clock, 'steal')
    clock.advance(1500)
    expect(guest.views.some((v) => v.world.players.guest.state === 'dribble')).toBe(true)
    expect(new Set(ofType(host.sent, 'steal').map((m) => m.n)).size).toBe(1)
    expect(ofType(guest.sent, 'stun')).toHaveLength(1)
    expect(host.views.some((v) => v.world.players.host.state === 'stunned')).toBe(true)
    // El balón sigue siendo del invitado en las dos vistas.
    expect(guest.last().world.owner).toBe('guest')
    expect(host.last().world.owner).toBe('guest')
    expect(sts(guest).every((m) => m.own === 'guest')).toBe(true)
  })

  it('sin regate, el robo del invitado quita el balón al anfitrión', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = liveWorld((w) => {
      w.owner = 'host'
      place(w, 'host', 300, 560)
      place(w, 'guest', 300, 500)
      w.ball = { x: 300, y: 526, vx: 0, vy: 0 }
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(1000)
    tap(guest, clock, 'steal')
    clock.advance(1500)
    expect(new Set(ofType(guest.sent, 'steal').map((m) => m.n)).size).toBe(1)
    expect(ofType(host.sent, 'stun')).toHaveLength(0)
    expect(sts(host).some((m) => m.own === 'guest' && m.hold === true)).toBe(true)
    expect(host.last().world.owner).toBe('guest')
    expect(guest.last().world.owner).toBe('guest')
    expect(guest.views.some((v) => v.world.players.guest.state === 'stunned')).toBe(false)
  })
})

describe('startFutsal: mensajes perdidos de robo y descolocado', () => {
  it('si se pierde el primer steal, el robo se repite mientras dura y quita el balón', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    let dropped = 0
    guest.drop = (d) => (d as Msg).t === 'steal' && dropped++ === 0
    const w = liveWorld((w) => {
      w.owner = 'host'
      place(w, 'host', 300, 560)
      place(w, 'guest', 300, 500)
      w.ball = { x: 300, y: 526, vx: 0, vy: 0 }
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(1000)
    tap(guest, clock, 'steal')
    clock.advance(1500)
    expect(dropped).toBeGreaterThan(1)
    expect(host.last().world.owner).toBe('guest')
    expect(guest.last().world.owner).toBe('guest')
  })

  it('si se pierde el mensaje stun, el st del dueño descoloca igualmente al atacante (una sola vez)', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    guest.drop = (d) => (d as Msg).t === 'stun'
    const w = liveWorld((w) => {
      w.owner = 'guest'
      place(w, 'guest', 300, 400, { fx: 1, fy: 0 })
      place(w, 'host', 300, 460)
      w.ball = { x: 334, y: 400, vx: 0, vy: 0 }
    })
    start(host, clock, w)
    start(guest, clock, w)
    clock.advance(1000)
    tap(guest, clock, 'dribble')
    clock.advance(100 - 2 * TICK)
    tap(host, clock, 'steal')
    clock.advance(1500)
    expect(sts(guest).some((m) => m.stun !== undefined)).toBe(true)
    const stunnedFrames = host.views.filter((v) => v.world.players.host.state === 'stunned').length
    expect(stunnedFrames).toBeGreaterThan(0)
    expect(stunnedFrames * TICK).toBeLessThanOrEqual(600 + 2 * TICK)
    expect(guest.last().world.owner).toBe('guest')
  })
})

describe('startFutsal: un gol del invitado por saque', () => {
  it('dos avisos de gol del invitado con el mismo saque cuentan una vez', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, liveWorld((w) => { w.ball = { x: 100, y: 600, vx: 0, vy: 0 } }))
    pair.inject('guest', HI)
    clock.advance(200)
    pair.inject('guest', guestSt(Date.now(), { hseq: 3, ko: 3, own: 'host', g: { n: 10, by: 'guest', ko: 3 } }))
    clock.advance(100)
    pair.inject('guest', guestSt(Date.now() + 1, { hseq: 3, ko: 3, own: 'host', g: { n: 11, by: 'guest', ko: 3 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 1 })
    // Un saque nuevo sí permite otro gol.
    pair.inject('guest', guestSt(Date.now() + 2, { hseq: 5, ko: 5, own: 'host', g: { n: 12, by: 'guest', ko: 5 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 2 })
  })

  it('un aviso de gol sin un saque nuevo (ko no mayor que el del último gol) no cuenta', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, liveWorld((w) => { w.ball = { x: 100, y: 600, vx: 0, vy: 0 } }))
    pair.inject('guest', HI)
    clock.advance(200)
    pair.inject('guest', guestSt(Date.now(), { hseq: 0, ko: 0, g: { n: 10, by: 'guest', ko: 0 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 0 })
  })
})

describe('startFutsal: goles', () => {
  /** Disparo del anfitrión que entra en la portería de arriba (dueño: el invitado). */
  const shotUp = () =>
    liveWorld((w) => {
      // Lejos del poste (x = 210) y tan rápido que el portero no llega.
      w.ball = { x: 230, y: 120, vx: 0, vy: -1200 }
      place(w, 'host', 560, 940)
      place(w, 'guest', 560, 300)
    })

  it('gol en la portería de arriba con lag: cuenta una vez y el invitado lo ve al instante', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup('p2p', { clock, latency: 150 })
    start(host, clock, shotUp())
    start(guest, clock, shotUp())
    clock.advance(3000)
    const k = guest.views.findIndex((v) => v.world.score.host === 1)
    expect(k).toBeGreaterThan(0)
    expect(viewAt(host, guest.times[k]).world.score.host).toBe(0)
    const withG = sts(guest).filter((m) => m.g !== undefined)
    expect(withG.length).toBeGreaterThanOrEqual(2)
    expect(new Set(withG.map((m) => m.g.n)).size).toBe(1)
    expect(withG[0].g.by).toBe('host')
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(sts(guest).at(-1)!.g).toBeUndefined()
    // Un aviso repetido muy tarde no vuelve a contar.
    pair.inject('guest', { ...withG[0], seq: Math.max(...sts(guest).map((m) => m.seq)) + 1 })
    clock.advance(1000)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    // Saca el que encaja: el invitado, con el balón en el centro de su mitad.
    const ko = sts(guest).find((m) => m.ko > 0)!
    expect(ko).toMatchObject({ own: 'guest' })
    expect(ko.b).toMatchObject({ x: FIELD_W / 2, y: 0.25 * FIELD_H })
  })

  it('un gol sin confirmar sobrevive a una recarga del invitado y cuenta una vez', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    let cut = true
    guest.drop = (d) => cut && (d as Msg).g !== undefined
    start(host, clock, shotUp())
    const g1 = start(guest, clock, shotUp())
    clock.advance(1000)
    const lost = sts(guest).filter((m) => m.g !== undefined)
    expect(lost.length).toBeGreaterThan(0)
    expect(host.last().world.score.host).toBe(0)
    cut = false
    g1.stop()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    guest.sent.length = 0
    guest.views.length = 0
    guest.times.length = 0
    start(guest, clock)
    clock.advance(1000)
    const resent = sts(guest).filter((m) => m.g !== undefined)
    expect(resent.length).toBeGreaterThan(0)
    expect(resent[0].g).toEqual(lost[0].g)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(sessionStorage.getItem('fs-pg:local-futsal')).toBeNull()
  })

  it('gol en la portería de abajo: lo cuenta el anfitrión y lo ve el invitado', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        w.ball = { x: 370, y: 880, vx: 0, vy: 1200 }
        place(w, 'host', 60, 600)
        place(w, 'guest', 60, 300)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    expect(host.last().world.score).toEqual({ host: 0, guest: 1 })
    expect(guest.last().world.score).toEqual({ host: 0, guest: 1 })
    expect(sts(host).at(-1)).toMatchObject({ own: 'host', score: { host: 0, guest: 1 } })
  })
})

describe('startFutsal: reloj, gol de oro y final', () => {
  it('el reloj a 0 con empate no termina; el siguiente gol sí', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(
      host,
      clock,
      liveWorld((w) => {
        w.clockMs = 300
        w.score = { host: 1, guest: 1 }
        w.ball = { x: 100, y: 600, vx: 0, vy: 0 }
        place(w, 'host', 500, 900)
      }),
    )
    pair.inject('guest', HI)
    clock.advance(1500)
    expect(host.last().world).toMatchObject({ clockMs: 0, golden: true, over: null })
    expect(sts(host).at(-1)).toMatchObject({ clock: 0, golden: true, over: null })
    expect(host.finish).not.toHaveBeenCalled()
    pair.inject('guest', guestSt(Date.now(), { hseq: 1, ko: 1, g: { n: 5, by: 'guest', ko: 1 } }))
    clock.advance(100)
    expect(host.last().world).toMatchObject({ over: 'guest', score: { host: 1, guest: 2 } })
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '1-2' }))
  })

  it("final → finish({winner, score:'2-1'}) en los dos lados con el marcador del anfitrión primero", () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        w.clockMs = 500
        w.score = { host: 2, guest: 1 }
        w.ball = { x: 100, y: 600, vx: 0, vy: 0 }
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    expect(guest.last().world.clockMs).toBeLessThan(500)
    clock.advance(2000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '2-1' }))
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '2-1' }))
    expect(sessionStorage.getItem(SCORE_KEY)).toBeNull()
    expect(sessionStorage.getItem(LIVE_KEY)).toBeNull()
  })

  it('el invitado no puede terminar la partida ni cambiar el reloj por su cuenta', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock, liveWorld((w) => (w.clockMs = 100)))
    const hostSt = { t: 'st', seq: 1, pl: { ...guestPl, y: 750, fy: -1 }, kx: 300, hseq: 0, own: 'host', ko: 0, epoch: 'e1', score: { host: 0, guest: 0 }, clock: 90_000, golden: false, pause: 0, over: null }
    pair.inject('host', hostSt)
    clock.advance(1000)
    expect(guest.finish).not.toHaveBeenCalled()
    expect(guest.last().world).toMatchObject({ clockMs: 90_000, golden: false, over: null })
  })
})

describe('startFutsal: recarga del anfitrión', () => {
  const midGame = () =>
    liveWorld((w) => {
      w.tick = 5000
      w.score = { host: 2, guest: 1 }
      w.clockMs = 100_000
      w.ball = { x: 100, y: 600, vx: 0, vy: 0 }
    })

  it.each([
    ['con su estado guardado', false],
    ['sin estado guardado (resume del invitado)', true],
  ])('recarga del anfitrión a mitad %s: marcador y reloj se conservan', (_n, lose) => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h1 = start(host, clock, midGame())
    start(guest, clock, midGame())
    clock.advance(1500)
    const before = host.last().world.clockMs
    expect(before).toBeLessThan(100_000)
    h1.stop()
    if (lose) sessionStorage.removeItem(SCORE_KEY)
    host.sent.length = 0
    start(host, clock)
    clock.advance(2000)
    if (lose) expect(ofType(guest.sent, 'resume')[0]).toMatchObject({ score: { host: 2, guest: 1 }, golden: false })
    expect(host.last().world.score).toEqual({ host: 2, guest: 1 })
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    const after = host.last().world.clockMs
    expect(after).toBeLessThanOrEqual(before)
    expect(after).toBeGreaterThan(before - 3000)
    expect(Math.abs(guest.last().world.clockMs - after)).toBeLessThan(200)
    expect(guest.last().waiting).toBe(false)
  })

  it('un resume con más tiempo del que había o en una partida nueva se ignora', () => {
    // Partida nueva (sin marca fs-live): se ignora.
    let clock = fakeClock()
    let s = setup()
    start(s.host, clock)
    s.pair.inject('guest', HI)
    clock.advance(100)
    s.pair.inject('guest', { t: 'resume', score: { host: 0, guest: 6 }, clockMs: 60_000, golden: false })
    clock.advance(100)
    expect(s.host.last().world.score).toEqual({ host: 0, guest: 0 })
    expect(s.host.last().world.clockMs).toBe(MATCH_MS)

    // Recarga real (marca, sin estado guardado): más tiempo del que había → se ignora; menos → se adopta.
    sessionStorage.clear()
    sessionStorage.setItem(LIVE_KEY, '1')
    clock = fakeClock()
    s = setup()
    start(s.host, clock, liveWorld((w) => (w.clockMs = 100_000)))
    s.pair.inject('guest', HI)
    clock.advance(100)
    s.pair.inject('guest', { t: 'resume', score: { host: 1, guest: 1 }, clockMs: 150_000, golden: false })
    clock.advance(100)
    expect(s.host.last().world.score).toEqual({ host: 0, guest: 0 })
    s.pair.inject('guest', { t: 'resume', score: { host: 1, guest: 1 }, clockMs: 90_000, golden: false })
    clock.advance(50)
    expect(s.host.last().world.score).toEqual({ host: 1, guest: 1 })
    expect(s.host.last().world.clockMs).toBeLessThanOrEqual(90_000)
    expect(s.host.last().world.ballHist.length).toBeLessThan(5)
  })
})

describe('startFutsal: pestaña oculta y stop', () => {
  it('con la pestaña oculta no se manda nada y el rival pasa a esperar', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    clock.advance(500)
    let state: DocumentVisibilityState = 'hidden'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
    document.dispatchEvent(new Event('visibilitychange'))
    const n = guest.sent.length
    clock.advance(3500)
    expect(guest.sent.length).toBe(n)
    expect(host.last().waiting).toBe(true)
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    clock.advance(500)
    expect(host.last().waiting).toBe(false)
  })

  it('tras recargar, un stun del historial (anterior a ready) no descoloca al jugador', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    pair.inject('guest', { t: 'stun', n: 123 })
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(100)
    expect(host.last().world.players.host.state).toBe('free')
  })

  it('stop cancela los temporizadores y los oyentes', () => {
    const clock = fakeClock()
    const { host } = setup()
    const c = start(host, clock)
    c.stop()
    expect(clock.pending()).toBe(0)
  })
})

describe('startFutsal: prueba larga', () => {
  /** PRNG determinista. */
  function mulberry32(seed: number) {
    let a = seed
    return () => {
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('60 s por relé con 150 ms de lag y 20 % de pérdida: un solo dueño, mismo marcador y sin congelarse', () => {
    const rnd = mulberry32(7)
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    let lossy = true
    host.drop = () => lossy && rnd() < 0.2
    guest.drop = () => lossy && rnd() < 0.2
    start(host, clock)
    start(guest, clock)
    const lastOwn = (s: SideSetup): Side | null => {
      for (let i = s.sent.length - 1; i >= 0; i--) if ((s.sent[i] as Msg).t === 'st') return (s.sent[i] as Msg).own
      return null
    }
    /** Juega «con ganas»: va a por el balón, lo lleva a la portería rival, chuta, regatea y roba con algo de azar. */
    const play = (s: SideSetup, side: Side) => {
      const v = s.last()?.world
      if (!v) return
      const p = v.players[side]
      const rv = v.players[side === 'host' ? 'guest' : 'host']
      const goalY = side === 'host' ? 0 : FIELD_H
      const target = v.owner === side ? { x: FIELD_W / 2 + (rnd() - 0.5) * 200, y: goalY } : v.ball
      let dx = target.x - p.x + (rnd() - 0.5) * 120
      let dy = target.y - p.y + (rnd() - 0.5) * 120
      const len = Math.hypot(dx, dy) || 1
      dx /= len
      dy /= len
      const scr = worldDirToScreen(dx, dy, side)
      const nearRival = dist(p, rv) < 90
      s.keys = {
        moveX: scr.x,
        moveY: scr.y,
        action1: v.owner === side && Math.abs(p.y - goalY) < 450 ? (rnd() < 0.85 ? 1 : 0) : 0,
        dribble: v.owner === side && nearRival && rnd() < 0.5 ? 1 : 0,
        steal: v.owner !== side && v.owner !== null && nearRival && rnd() < 0.5 ? 1 : 0,
      }
    }
    let both = 0
    let worst = 0
    let ballMoves = 0
    let prevBall = { x: 0, y: 0 }
    for (let t = 0; t < 60_000; t += TICK) {
      if (Math.floor(t / 100) !== Math.floor((t + TICK) / 100)) {
        play(host, 'host')
        play(guest, 'guest')
      }
      clock.advance(TICK)
      const dual = lastOwn(host) === 'host' && lastOwn(guest) === 'guest'
      both = dual ? both + TICK : 0
      worst = Math.max(worst, both)
      const b = host.last().world.ball
      if (dist(b, prevBall) > 0.5) ballMoves++
      prevBall = { x: b.x, y: b.y }
    }
    expect(worst).toBeLessThanOrEqual(500)
    expect(ballMoves).toBeGreaterThan(300)
    // Ha habido juego de verdad: cambios de dueño, robos y goles.
    expect(Math.max(...sts(host).map((m) => m.hseq))).toBeGreaterThan(20)
    expect(ofType(guest.sent, 'steal').length + ofType(host.sent, 'steal').length).toBeGreaterThan(0)
    expect(Math.max(...sts(host).map((m) => m.ko))).toBeGreaterThan(0)
    lossy = false
    host.keys = {}
    guest.keys = {}
    clock.advance(3000)
    expect(guest.last().world.score).toEqual(host.last().world.score)
    expect(host.last().waiting).toBe(false)
    expect(guest.last().waiting).toBe(false)
    const t1 = host.last().world.tick
    clock.advance(500)
    expect(host.last().world.tick).toBeGreaterThan(t1)
  })
})

describe('startFutsal: estadísticas y ¡GOL!', () => {
  const rowOf = (r: MatchResult | undefined, label: string) => r!.stats!.rows.find((x) => x.label === label)!
  const lastResult = (s: SideSetup) => s.finish.mock.calls.at(-1)?.[0]

  it('finish lleva Goles, Tiros y Posesión; tras recargar (sin datos) no hay valores incoherentes', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        w.clockMs = 500
        w.score = { host: 2, guest: 1 }
        w.ball = { x: 100, y: 600, vx: 0, vy: 0 }
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(3000)
    const r = lastResult(host)
    expect(r!.stats!.rows.map((x) => x.label)).toEqual(['Goles', 'Tiros', 'Posesión'])
    expect(rowOf(r, 'Goles')).toMatchObject({ me: '2', opp: '1' })
    // Un gol cuenta como tiro aunque no se haya visto el chute; sin posesión medida, «—».
    expect(rowOf(r, 'Tiros')).toMatchObject({ me: '2', opp: '1' })
    expect(rowOf(r, 'Posesión')).toMatchObject({ me: '—', opp: '—' })
    expect(rowOf(lastResult(guest), 'Goles')).toMatchObject({ me: '1', opp: '2' })
  })

  it('cuenta mis tiros, los del rival y la posesión (que suma 100 %)', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        w.clockMs = 7000
        w.score = { host: 0, guest: 1 }
        place(w, 'host', 150, 900, { fx: 1, fy: 0 })
        w.owner = 'host'
        w.ball = { x: 150 + 34, y: 900, vx: 0, vy: 0 }
        place(w, 'guest', 450, 300)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(2000)
    host.keys.action1 = 1
    clock.advance(1000 + 2 * TICK)
    host.keys.action1 = 0
    clock.advance(12000)
    const h = lastResult(host)
    const g = lastResult(guest)
    expect(rowOf(h, 'Tiros')).toMatchObject({ me: '1', opp: '1' })
    expect(rowOf(g, 'Tiros')).toMatchObject({ me: '1', opp: '1' })
    for (const r of [h, g]) {
      const p = rowOf(r, 'Posesión')
      expect(parseInt(p.me) + parseInt(p.opp)).toBe(100)
    }
    expect(parseInt(rowOf(h, 'Posesión').me)).toBeGreaterThan(50)
    expect(parseInt(rowOf(g, 'Posesión').opp)).toBeGreaterThan(50)
  })

  it('lastGoal aparece al marcar (en los dos lados) y no al cargar una partida con goles', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const shotUp = () =>
      liveWorld((w) => {
        w.ball = { x: 230, y: 120, vx: 0, vy: -1200 }
        place(w, 'host', 560, 940)
        place(w, 'guest', 560, 300)
        w.score = { host: 3, guest: 2 }
      })
    start(host, clock, shotUp())
    start(guest, clock, shotUp())
    clock.advance(500)
    expect(host.views[0].lastGoal ?? null).toBeNull()
    expect(guest.views[0].lastGoal ?? null).toBeNull()
    clock.advance(2500)
    expect(host.last().lastGoal).toEqual({ n: 1, by: 'host' })
    expect(guest.last().lastGoal).toEqual({ n: 1, by: 'host' })
  })

  it('un invitado que recarga a mitad de partida (2-1) no ve un «¡GOL!» falso, pero sí uno real después', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    const shotUp = () =>
      liveWorld((w) => {
        w.ball = { x: 230, y: 120, vx: 0, vy: -1200 }
        place(w, 'host', 560, 940)
        place(w, 'guest', 560, 300)
        w.ball = { x: 100, y: 600, vx: 0, vy: 0 }
      })
    start(guest, clock, shotUp())
    clock.advance(100) // primeros fotogramas, aún sin saber nada del anfitrión (0-0 local)
    // Primer st del anfitrión con el marcador real, tras recargar.
    pair.inject('host', { t: 'st', seq: 1, pl: { ...guestPl, x: 300, y: 800, fy: -1 }, kx: 300, hseq: 0, own: 'host', ko: 0, epoch: 'e1', score: { host: 2, guest: 1 }, clock: 60_000, golden: false, pause: 0, over: null })
    clock.advance(500)
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    for (const v of guest.views) expect(v.lastGoal ?? null).toBeNull()
    // Un gol real después (el anfitrión informa 3-1) sí lo levanta, con su autor.
    pair.inject('host', { t: 'st', seq: 2, pl: { ...guestPl, x: 300, y: 800, fy: -1 }, kx: 300, hseq: 0, own: 'host', ko: 0, epoch: 'e1', score: { host: 3, guest: 1 }, clock: 59_000, golden: false, pause: 0, over: null })
    clock.advance(200)
    expect(guest.last().lastGoal).toEqual({ n: 1, by: 'host' })
    void host
  })
})
