import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, InputAction, InputSource, MatchResult, MatchSession } from '../../../src/core/contracts'
import { COURT_H, COURT_W, MATCH_MS, RIM, TICK_HZ } from '../../../src/games/basketball/config'
import { createInputReader, startBasketball, type BcView } from '../../../src/games/basketball/controller'
import { initialWorld, isThree, type Side, type Vec, type World } from '../../../src/games/basketball/physics'
import { createLocalSession } from '../../../src/games/local-session'

const TICK = 1000 / TICK_HZ
const GAME: GameModule = { id: 'basketball', name: 'Baloncesto', mode: 'realtime', mount: () => ({ destroy() {} }) }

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
  views: BcView[]
  times: number[]
  finish: ReturnType<typeof vi.fn<(r: MatchResult) => void>>
  drop?: (d: unknown) => boolean
  last(): BcView
}

/** Par de lados sobre una sesión local síncrona; con `latency`, cada mensaje llega `latency` ms después. */
function setup(transport: 'p2p' | 'relay' = 'p2p', net: { clock?: Clock; latency?: number } = {}) {
  const pair = createLocalSession(GAME, { sync: true })
  const wrap = (base: MatchSession): SideSetup => {
    const s = {} as SideSetup
    s.keys = {}
    s.sent = []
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
  const c = startBasketball(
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

const SCORE_KEY = 'bc-score:local-basketball'
const LIVE_KEY = 'bc-live:local-basketball'

type Msg = Record<string, any>
const ofType = (msgs: unknown[], t: string) => msgs.filter((m) => (m as { t: string }).t === t) as Msg[]
const sts = (s: SideSetup) => ofType(s.sent, 'st')
const lastOwn = (s: SideSetup): Side | null => {
  for (let i = s.sent.length - 1; i >= 0; i--) if ((s.sent[i] as Msg).t === 'st') return (s.sent[i] as Msg).own
  return null
}
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
const maxScore = (s: SideSetup, side: Side) => Math.max(...s.views.map((v) => v.world.score[side]))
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
/** `side` lleva el balón en (x, y), mirando al aro. */
function holding(w: World, side: Side, x: number, y: number) {
  place(w, side, x, y, { fx: 1, fy: 0 })
  w.owner = side
  w.lastTouch = side
  w.ball = { x: x + 36, y, z: 0, vx: 0, vy: 0, vz: 0 }
}
/** Pulsa una tecla durante un par de ticks. */
function tap(s: SideSetup, clock: Clock, a: InputAction) {
  s.keys[a] = 1
  clock.advance(2 * TICK)
  s.keys[a] = 0
}
/** Mantiene «Tirar» `ms` y suelta: con 620 ms se suelta en el punto ideal (verde). */
function shoot(s: SideSetup, clock: Clock, ms = 620) {
  s.keys.action1 = 1
  clock.advance(ms)
  s.keys.action1 = 0
}
const shotSt = (s: SideSetup) => sts(s).find((m) => m.shot !== undefined)

/** Triple del anfitrión desde (440, 350) sin defensa encima (el invitado, a un lado). */
const tripleWorld = (hostScore = 0, guestAt: Vec = { x: 440, y: 520 }) =>
  liveWorld((w) => {
    holding(w, 'host', 440, 350)
    place(w, 'guest', guestAt.x, guestAt.y)
    w.score = { host: hostScore, guest: 0 }
  })

describe('createInputReader', () => {
  const src = (keys: Partial<Record<InputAction, number>>): InputSource => ({ get: (a) => keys[a] ?? 0, destroy() {} })

  it('lee ejes sin giro, tiro mantenido; crossover y robo cuentan flancos de subida', () => {
    const keys: Partial<Record<InputAction, number>> = { moveX: 0.5, moveY: -1 }
    const read = createInputReader(src(keys))
    expect(read()).toEqual({ mx: 0.5, my: -1, shoot: false, dribble: 0, steal: 0 })
    keys.dribble = 1
    keys.action1 = 1
    expect(read()).toMatchObject({ shoot: true, dribble: 1, steal: 0 })
    expect(read()).toMatchObject({ shoot: true, dribble: 1 })
    keys.dribble = 0
    keys.steal = 1
    expect(read()).toMatchObject({ dribble: 1, steal: 1 })
  })

  it('sin entrada los ejes son 0 (no −0)', () => {
    const r = createInputReader(src({ moveX: -0, moveY: -0 }))()
    expect(Object.is(r.mx, 0) && Object.is(r.my, 0)).toBe(true)
  })
})

describe('startBasketball: arranque', () => {
  it('ningún lado manda nada antes de ready(), y se espera hasta oír al rival', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h = start(host, clock, undefined, { ready: false })
    start(guest, clock, undefined, { ready: false })
    clock.advance(1000)
    expect(host.sent).toHaveLength(0)
    expect(host.last().waiting).toBe(true)
    h.ready()
    clock.advance(100)
    expect(host.sent.length).toBeGreaterThan(0)
  })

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
    expect(host.last()).toMatchObject({ mySide: 'host', transport, waiting: false, canBlock: false })
  })

  it('los dos ven la pista igual: «derecha» acerca al aro a los dos', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock, liveWorld((w) => place(w, 'guest', 300, 600)))
    start(guest, clock, liveWorld((w) => place(w, 'guest', 300, 600)))
    host.keys.moveX = 1
    guest.keys.moveX = 1
    clock.advance(500)
    expect(host.last().world.players.host.x).toBeGreaterThan(400)
    expect(guest.last().world.players.guest.x).toBeGreaterThan(350)
    expect(host.last().world.players.guest.x).toBeGreaterThan(330)
  })
})

describe('startBasketball: tiro con lag', () => {
  it.each([
    ['sin pérdidas', 'none'],
    ['con el st del tiro perdido una vez', 'lose'],
    ['con recarga del invitado a mitad del vuelo', 'reload'],
  ] as const)('con 150 ms por relé, un triple que entra lo ven entrar los dos y suma 3 una sola vez (%s)', (_n, mode) => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    let dropped = 0
    if (mode === 'lose') host.drop = (d) => (d as Msg).shot !== undefined && dropped++ === 0
    start(host, clock, tripleWorld())
    const g1 = start(guest, clock, tripleWorld())
    clock.advance(1000)
    shoot(host, clock)
    if (mode === 'reload') {
      clock.advance(400)
      g1.stop()
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
      guest.views.length = 0
      guest.times.length = 0
      start(guest, clock)
    }
    clock.advance(3000)
    const s = shotSt(host)!
    expect(s.shot).toMatchObject({ by: 'host', points: 3, make: true })
    if (mode === 'lose') expect(dropped).toBeGreaterThan(1)
    // El invitado ve el tiro en el aire y que entra.
    expect(guest.views.some((v) => v.world.shot?.by === 'host' && v.world.shot.make && v.world.shot.t > 0)).toBe(true)
    expect(guest.views.some((v) => v.world.shot?.by === 'host' && dist(v.world.ball, RIM) < 40)).toBe(true)
    // Suma 3 una sola vez, en los dos lados.
    expect(host.last().world.score).toEqual({ host: 3, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 3, guest: 0 })
    expect(maxScore(host, 'host')).toBe(3)
    expect(maxScore(guest, 'host')).toBe(3)
    // Saca el que encaja: el invitado, con el balón en el punto de saque.
    const ko = sts(host).find((m) => m.ko > 0)!
    expect(ko).toMatchObject({ own: 'guest', hold: true })
    expect(guest.last().world.owner).toBe('guest')
    expect(host.last().world.owner).toBe('guest')
  })

  it('triple del invitado con el st del tiro perdido: lo cuenta el anfitrión una vez y se ve en los dos', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    let dropped = 0
    guest.drop = (d) => (d as Msg).shot !== undefined && dropped++ === 0
    const w = () =>
      liveWorld((w) => {
        holding(w, 'guest', 440, 350)
        place(w, 'host', 440, 520)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    shoot(guest, clock)
    clock.advance(3000)
    expect(shotSt(guest)!.shot).toMatchObject({ by: 'guest', points: 3, make: true })
    expect(host.views.some((v) => v.world.shot?.by === 'guest' && v.world.shot.make)).toBe(true)
    const withG = sts(guest).filter((m) => m.g !== undefined)
    expect(withG.length).toBeGreaterThan(0)
    expect(withG[0].g).toMatchObject({ by: 'guest', points: 3 })
    expect(host.last().world.score).toEqual({ host: 0, guest: 3 })
    expect(guest.last().world.score).toEqual({ host: 0, guest: 3 })
    expect(maxScore(host, 'guest')).toBe(3)
    expect(maxScore(guest, 'guest')).toBe(3)
    expect(sts(guest).at(-1)!.g).toBeUndefined()
    expect(sessionStorage.getItem('bc-pg:local-basketball')).toBeNull()
    // Saca el anfitrión (encajó).
    expect(host.last().world.owner).toBe('host')
    expect(guest.last().world.owner).toBe('host')
  })

  it('un aviso de canasta repetido o de la misma posesión no cuenta dos veces', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, liveWorld())
    pair.inject('guest', HI)
    clock.advance(200)
    const pl = { x: 300, y: 350, vx: 0, vy: 0, fx: 1, fy: 0, state: 'free', stateMs: 0, meterMs: 0, dribbleCd: 0, stealCd: 0 }
    const gst = (seq: number, extra: Msg) => ({ t: 'st', seq, pl, own: 'host', ...extra })
    pair.inject('guest', gst(Date.now(), { hseq: 3, ko: 3, g: { n: 10, by: 'guest', points: 2, poss: 3 } }))
    clock.advance(100)
    pair.inject('guest', gst(Date.now() + 1, { hseq: 3, ko: 3, g: { n: 11, by: 'guest', points: 3, poss: 3 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 2 })
    pair.inject('guest', gst(Date.now() + 2, { hseq: 5, ko: 5, g: { n: 12, by: 'guest', points: 3, poss: 5 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 5 })
    // El invitado no puede avisar de canastas del anfitrión.
    pair.inject('guest', gst(Date.now() + 3, { hseq: 7, ko: 7, g: { n: 13, by: 'host', points: 3, poss: 7 } }))
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 5 })
  })
})

describe('startBasketball: tapón con lag', () => {
  /** El invitado, al lado del tirador (a 60 u, fuera del cono de defensa). */
  const blockWorld = () => tripleWorld(0, { x: 440, y: 410 })

  it('tapón a tiempo con 150 ms: nadie suma y el balón pasa al taponador', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    start(host, clock, blockWorld())
    start(guest, clock, blockWorld())
    clock.advance(1000)
    shoot(host, clock)
    host.keys.moveY = -1 // el tirador se aparta tras soltar (lejos del invitado y del balón)
    // El invitado ve el tiro ~150 ms tarde, ya adelantado por la latencia; tapona en cuanto lo ve:
    // su aviso llega antes de 2·latencia + 100 ms desde que se soltó.
    clock.advance(170)
    expect(guest.last().canBlock).toBe(true)
    tap(guest, clock, 'steal')
    clock.advance(3000)
    const blocks = ofType(guest.sent, 'block')
    expect(blocks.length).toBeGreaterThan(0)
    expect(blocks[0].n).toBe(shotSt(host)!.shot.n)
    expect(shotSt(host)!.shot.make).toBe(true)
    expect(maxScore(host, 'host')).toBe(0)
    expect(maxScore(guest, 'host')).toBe(0)
    expect(lastOwn(host)).toBe('guest')
    expect(lastOwn(guest)).toBe('guest')
    expect(host.last().world.shot).toBeNull()
    expect(guest.last().world.shot).toBeNull()
  })

  it('tapón a la carga con 150 ms (n = -1): el tiro no sale y el balón pasa al taponador', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    start(host, clock, blockWorld())
    start(guest, clock, blockWorld())
    clock.advance(1000)
    host.keys.action1 = 1
    clock.advance(300)
    expect(guest.last().canBlock).toBe(true)
    tap(guest, clock, 'steal')
    clock.advance(600)
    host.keys.action1 = 0
    host.keys.moveY = -1
    clock.advance(2000)
    expect(ofType(guest.sent, 'block')[0]).toMatchObject({ n: -1 })
    expect(shotSt(host)).toBeUndefined()
    expect(maxScore(host, 'host')).toBe(0)
    expect(lastOwn(host)).toBe('guest')
    expect(lastOwn(guest)).toBe('guest')
  })

  it('con el robo en recarga no se ofrece «Tapón» (Q no haría nada)', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 440, 350)
        place(w, 'guest', 440, 410, { stealCd: 5000 })
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    host.keys.action1 = 1
    clock.advance(300)
    expect(guest.last().world.players.host.state).toBe('shooting')
    expect(guest.last().canBlock).toBe(false)
  })

  /** Desde el primer fotograma del invitado sin tiro tras taponar, el tiro no vuelve a aparecer (no se deshace). */
  const blockStays = (s: SideSetup) => {
    const k = s.views.findIndex((v, i) => i > 0 && s.views[i - 1].world.shot && !v.world.shot && v.world.score.host === 0)
    expect(k).toBeGreaterThan(0)
    expect(s.views.slice(k).some((v) => v.world.shot)).toBe(false)
  }

  it('tapón al final de la ventana (≈ 340 ms en su vista) con 150 ms: se acepta, nadie suma y no se deshace', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    start(host, clock, blockWorld())
    start(guest, clock, blockWorld())
    clock.advance(1000)
    shoot(host, clock)
    clock.advance(305)
    expect(guest.last().canBlock).toBe(true)
    const t = guest.last().world.shot!.t
    expect(t).toBeGreaterThan(300)
    tap(guest, clock, 'steal')
    host.keys.moveY = -1 // el tirador se aparta (lejos del invitado y del balón)
    clock.advance(3000)
    expect(ofType(guest.sent, 'block').length).toBeGreaterThan(0)
    expect(maxScore(host, 'host')).toBe(0)
    expect(maxScore(guest, 'host')).toBe(0)
    blockStays(guest)
    expect(lastOwn(host)).toBe('guest')
    expect(lastOwn(guest)).toBe('guest')
  })

  it('tapón que llega fuera de ventana (> BLOCK_WINDOW_MS + latencia + 100 ms): se rechaza y la canasta cuenta', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, blockWorld())
    pair.inject('guest', HI)
    clock.advance(300)
    shoot(host, clock)
    clock.advance(500) // sin latencia medida: ventana de 350 + 0 + 100 ms
    const sh = shotSt(host)!
    expect(host.last().world.shot).not.toBeNull()
    const hseq = sts(host).at(-1)!.hseq
    pair.inject('guest', { t: 'block', n: sh.shot.n, hseq })
    clock.advance(10)
    expect(sts(host).at(-1)!.hseq).toBe(hseq + 1) // reafirma su tiro
    clock.advance(2000)
    expect(host.last().world.score).toEqual({ host: 3, guest: 0 })
  })

  it('tiro corto a punto de entrar: no se puede taponar en local (sin «Tapón», sin aviso) y cuenta', () => {
    const clock = fakeClock()
    // Con 250 ms de lag, a un tiro corto, parado (T ≈ 585 ms), solo le quedan < latencia + 50 ms cuando el invitado la ve pasados ~285 ms.
    const { host, guest } = setup('relay', { clock, latency: 250 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 850, 350)
        place(w, 'guest', 850, 410)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1500)
    shoot(host, clock)
    host.keys.moveY = -1
    clock.advance(310)
    const v = guest.last()
    expect(v.world.shot?.by).toBe('host')
    expect(v.world.shot!.t).toBeLessThanOrEqual(350)
    expect(v.canBlock).toBe(false)
    tap(guest, clock, 'steal')
    clock.advance(2500)
    expect(ofType(guest.sent, 'block')).toHaveLength(0)
    expect(host.last().world.score).toEqual({ host: 2, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 2, guest: 0 })
  })

  it('un tapón a un tiro que ya no existe se ignora', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, tripleWorld())
    pair.inject('guest', HI)
    clock.advance(300)
    shoot(host, clock)
    clock.advance(2000)
    expect(host.last().world.score.host).toBe(3)
    const hseq = sts(host).at(-1)!.hseq
    pair.inject('guest', { t: 'block', n: shotSt(host)!.shot.n, hseq })
    pair.inject('guest', { t: 'block', n: -1, hseq })
    clock.advance(500)
    expect(host.last().world.score.host).toBe(3)
    expect(lastOwn(host)).toBe('guest')
  })
})

describe('startBasketball: finta y bandeja con lag', () => {
  const near = () =>
    liveWorld((w) => {
      holding(w, 'host', 440, 350)
      place(w, 'guest', 440, 410)
    })
  function play(transport: 'relay' | 'p2p' = 'relay') {
    const clock = fakeClock()
    const { host, guest } = setup(transport, { clock, latency: 150 })
    start(host, clock, near())
    start(guest, clock, near())
    clock.advance(1000)
    return { clock, host, guest }
  }

  it.each([
    ['viendo aún la carga (tapón)', 180],
    ['viendo ya la finta (robo)', 300],
  ])('el rival que salta a la finta %s queda descolocado y no hay tiro', (_n, wait) => {
    const { clock, host, guest } = play()
    host.keys.action1 = 1
    clock.advance(80)
    host.keys.action1 = 0
    clock.advance(wait - 80)
    expect(['shooting', 'fake']).toContain(guest.last().world.players.host.state)
    tap(guest, clock, 'steal')
    clock.advance(600)
    expect(guest.views.some((v) => v.world.players.guest.state === 'stunned')).toBe(true)
    expect(shotSt(host)).toBeUndefined()
    expect(lastOwn(host)).toBe('host')
    expect(lastOwn(guest)).toBe('host')
    expect(host.last().world.owner).toBe('host')
  })

  /** Avanza hasta el último tick de la finta del anfitrión: una pulsación ya carga en el siguiente. */
  function untilFakeEnds(host: SideSetup, clock: Clock) {
    const p = () => host.last().world.players.host
    for (let i = 0; i < 40 && !(p().state === 'fake' && p().stateMs <= TICK + 1e-6); i++) clock.advance(TICK)
    expect(p().state).toBe('fake')
  }

  it('tapón a la carga REAL justo después de una finta: se tapa y el que salta no queda descolocado', () => {
    const { clock, host, guest } = play('p2p')
    host.keys.action1 = 1
    clock.advance(80)
    host.keys.action1 = 0
    untilFakeEnds(host, clock)
    host.keys.action1 = 1 // carga nueva en cuanto acaba la finta (≈ 300 ms)
    clock.advance(130)
    for (let i = 0; i < 30 && guest.last().world.players.host.state !== 'shooting'; i++) clock.advance(TICK)
    expect(guest.last().world.players.host.state).toBe('shooting')
    tap(guest, clock, 'steal')
    clock.advance(330)
    host.keys.action1 = 0
    host.keys.moveY = -1
    clock.advance(1500)
    expect(ofType(guest.sent, 'block')[0]).toMatchObject({ n: -1 })
    expect(guest.views.some((v) => v.world.players.guest.state === 'stunned')).toBe(false)
    expect(shotSt(host)).toBeUndefined()
    expect(lastOwn(host)).toBe('guest')
    expect(lastOwn(guest)).toBe('guest')
  })

  it('aviso de tapón (n = −1) con la carga REAL en marcha tras una finta: es un tapón, no hay descolocado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, near())
    pair.inject('guest', HI)
    clock.advance(1000)
    host.keys.action1 = 1
    clock.advance(80)
    host.keys.action1 = 0
    untilFakeEnds(host, clock)
    host.keys.action1 = 1
    clock.advance(TICK)
    expect(host.last().world.players.host.state).toBe('shooting')
    pair.inject('guest', { t: 'block', n: -1, hseq: sts(host).at(-1)!.hseq })
    clock.advance(TICK)
    expect(ofType(host.sent, 'stun')).toHaveLength(0)
    expect(lastOwn(host)).toBe('guest')
  })

  it('robo que llega con la carga REAL ya en marcha tras una finta: es un robo normal', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, near())
    pair.inject('guest', HI)
    clock.advance(1000)
    host.keys.action1 = 1
    clock.advance(80)
    host.keys.action1 = 0
    untilFakeEnds(host, clock)
    host.keys.action1 = 1
    clock.advance(TICK)
    expect(host.last().world.players.host.state).toBe('shooting')
    pair.inject('guest', { t: 'steal', n: 1 })
    clock.advance(TICK)
    expect(ofType(host.sent, 'stun')).toHaveLength(0)
    expect(lastOwn(host)).toBe('guest')
  })

  it('una bandeja entrando sale en el acto, viaja con kind y cuenta 2 en los dos', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 700, 350)
        place(w, 'guest', 300, 600)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1500)
    host.keys.moveX = 1
    for (let i = 0; i < 200 && RIM.x - host.last().world.players.host.x > 115; i++) clock.advance(TICK)
    host.keys.action1 = 1
    clock.advance(3 * TICK)
    expect(host.last().world.shot?.kind).toBe('layup')
    host.keys.action1 = 0
    host.keys.moveX = 0
    clock.advance(3000)
    expect(shotSt(host)!.shot.kind).toBe('layup')
    expect(guest.views.some((v) => v.world.shot?.kind === 'layup')).toBe(true)
    expect(guest.last().world.score).toEqual({ host: 2, guest: 0 })
  })
})

describe('startBasketball: regla de sacar con lag', () => {
  it('rebote defensivo con lag: el que lo coge no puede tirar hasta salir de la línea de 3', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    // Rebote del tiro fallado del anfitrión: suelto, tocado por última vez por él, hacia el invitado.
    const w = () =>
      liveWorld((w) => {
        w.owner = null
        w.lastTouch = 'host'
        w.ball = { x: 800, y: 350, z: 0, vx: -320, vy: 0, vz: 0 }
        place(w, 'guest', 680, 350, { fx: 1, fy: 0 })
        place(w, 'host', 860, 120)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1500)
    expect(guest.last().world.owner).toBe('guest')
    expect(guest.last().world.mustClear).toBe('guest')
    expect(isThree(guest.last().world.players.guest)).toBe(false)
    // Dentro de la línea: «Tirar» no carga.
    guest.keys.action1 = 1
    clock.advance(400)
    guest.keys.action1 = 0
    expect(guest.views.some((v) => v.world.players.guest.state === 'shooting')).toBe(false)
    expect(shotSt(guest)).toBeUndefined()
    expect(host.last().world.owner).toBe('guest')
    // Sale de la línea de 3 y ya puede tirar.
    guest.keys.moveX = -1
    clock.advance(1500)
    guest.keys.moveX = 0
    clock.advance(100)
    expect(isThree(guest.last().world.players.guest)).toBe(true)
    expect(guest.last().world.mustClear).toBeNull()
    shoot(guest, clock)
    clock.advance(100)
    expect(shotSt(guest)).toBeDefined()
  })
})

describe('startBasketball: final', () => {
  it("de 19 a 22 con un triple: termina con finish({winner, score:'22-…'})", () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    start(host, clock, tripleWorld(19))
    start(guest, clock, tripleWorld(19))
    clock.advance(1000)
    shoot(host, clock)
    clock.advance(3000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '22-0' }))
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '22-0' }))
    expect(sessionStorage.getItem(SCORE_KEY)).toBeNull()
    expect(sessionStorage.getItem(LIVE_KEY)).toBeNull()
  })

  it('reloj a 0 con empate → canasta de oro; la siguiente canasta termina', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 700, 350)
        place(w, 'guest', 300, 600)
        w.clockMs = 300
        w.score = { host: 4, guest: 4 }
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(800)
    expect(host.last().world).toMatchObject({ clockMs: 0, golden: true, over: null })
    expect(guest.last().world).toMatchObject({ clockMs: 0, golden: true, over: null })
    expect(host.finish).not.toHaveBeenCalled()
    shoot(host, clock)
    clock.advance(2000)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '6-4' }))
    expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '6-4' }))
  })

  it('canasta de oro del invitado: la cuenta el anfitrión y termina', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        holding(w, 'guest', 700, 350)
        place(w, 'host', 300, 600)
        w.clockMs = 300
        w.score = { host: 4, guest: 4 }
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(800)
    shoot(guest, clock)
    clock.advance(2000)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '4-6' }))
    expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '4-6' }))
  })

  /** Anfitrión 2-0; el invitado tira un triple bueno desde (440, 350) a los 1000 ms (suelta ≈ 1500 ms). */
  function buzzer(clockMs: number) {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'guest', 440, 350)
        place(w, 'host', 440, 520)
        w.score = { host: 2, guest: 0 }
        w.clockMs = clockMs
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    shoot(guest, clock)
    clock.advance(3000)
    const shotOk = guest.views.some((v) => v.world.shot?.by === 'guest' && v.world.shot.make && v.world.shot.points === 3)
    return { host, guest, shotOk }
  }

  it.each([1300, 1400, 1450])(
    'triple del invitado sobre la bocina con 150 ms (reloj del anfitrión %i ms): llega tras el 0 y cuenta, 2-3',
    (clockMs) => {
      const { host, guest, shotOk } = buzzer(clockMs)
      expect(shotOk).toBe(true)
      // Cuando el invitado suelta, su marcador aún muestra tiempo.
      expect(host.finish).toHaveBeenCalledTimes(1)
      expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '2-3' }))
      expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '2-3' }))
    },
  )

  it.each([900, 1080])(
    'triple del invitado soltado tras la bocina (reloj del anfitrión %i ms): no cuenta, 2-0',
    (clockMs) => {
      const { host, guest } = buzzer(clockMs)
      expect(host.finish).toHaveBeenCalledTimes(1)
      expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'me', score: '2-0' }))
      expect(guest.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '2-0' }))
      expect(maxScore(host, 'guest')).toBe(0)
    },
  )

  it('con el reloj del anfitrión en 0 (margen de la bocina) el anfitrión no puede soltar un tiro', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 440, 350)
        place(w, 'guest', 440, 520)
        w.score = { host: 0, guest: 2 }
        w.clockMs = 700
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(400)
    // El reloj llega a 0 hacia los 870 ms; suelta hacia los 950 ms, dentro del margen.
    shoot(host, clock, 550)
    clock.advance(3000)
    expect(host.views.some((v) => v.world.shot !== null)).toBe(false)
    expect(host.finish).toHaveBeenCalledWith(expect.objectContaining({ winner: 'opponent', score: '0-2' }))
  })

  it('el invitado no puede terminar la partida ni cambiar el reloj por su cuenta', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock, liveWorld((w) => (w.clockMs = 100)))
    const pl = { x: 300, y: 350, vx: 0, vy: 0, fx: 1, fy: 0, state: 'free', stateMs: 0, meterMs: 0, dribbleCd: 0, stealCd: 0 }
    pair.inject('host', { t: 'st', seq: 1, pl, hseq: 0, own: 'host', ko: 0, epoch: 'e1', score: { host: 0, guest: 0 }, clock: 90_000, golden: false, pause: 0, over: null })
    clock.advance(1000)
    expect(guest.finish).not.toHaveBeenCalled()
    expect(guest.last().world).toMatchObject({ clockMs: 90_000, golden: false, over: null })
  })
})

describe('startBasketball: crossover y robo con 150 ms de lag', () => {
  it('crossover del invitado contra robo del anfitrión: el anfitrión queda descolocado', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'guest', 300, 350)
        place(w, 'host', 300, 410)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    tap(guest, clock, 'dribble')
    clock.advance(100 - 2 * TICK)
    tap(host, clock, 'steal')
    clock.advance(1500)
    expect(guest.views.some((v) => v.world.players.guest.state === 'dribble')).toBe(true)
    expect(new Set(ofType(host.sent, 'steal').map((m) => m.n)).size).toBe(1)
    expect(ofType(guest.sent, 'stun')).toHaveLength(1)
    expect(host.views.some((v) => v.world.players.host.state === 'stunned')).toBe(true)
    expect(guest.last().world.owner).toBe('guest')
    expect(host.last().world.owner).toBe('guest')
    expect(sts(guest).every((m) => m.own === 'guest')).toBe(true)
  })

  it('sin crossover, el robo del invitado quita el balón y le obliga a sacar', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    const w = () =>
      liveWorld((w) => {
        holding(w, 'host', 600, 350)
        place(w, 'guest', 600, 410)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(1000)
    tap(guest, clock, 'steal')
    clock.advance(1500)
    expect(ofType(host.sent, 'stun')).toHaveLength(0)
    expect(sts(host).some((m) => m.own === 'guest' && m.hold === true && m.mc === 'guest')).toBe(true)
    expect(host.last().world.owner).toBe('guest')
    expect(guest.last().world.owner).toBe('guest')
    expect(guest.last().world.mustClear).toBe('guest')
  })
})

describe('startBasketball: recarga del anfitrión', () => {
  const midGame = () =>
    liveWorld((w) => {
      w.tick = 5000
      w.score = { host: 9, guest: 7 }
      w.clockMs = 100_000
      place(w, 'guest', 300, 600)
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
    if (lose) expect(ofType(guest.sent, 'resume')[0]).toMatchObject({ score: { host: 9, guest: 7 }, golden: false })
    expect(host.last().world.score).toEqual({ host: 9, guest: 7 })
    expect(guest.last().world.score).toEqual({ host: 9, guest: 7 })
    const after = host.last().world.clockMs
    expect(after).toBeLessThanOrEqual(before)
    expect(after).toBeGreaterThan(before - 3000)
    expect(Math.abs(guest.last().world.clockMs - after)).toBeLessThan(200)
    expect(guest.last().waiting).toBe(false)
  })

  it('un resume en una partida nueva se ignora', () => {
    const clock = fakeClock()
    const s = setup()
    start(s.host, clock)
    s.pair.inject('guest', HI)
    clock.advance(100)
    s.pair.inject('guest', { t: 'resume', score: { host: 0, guest: 20 }, clockMs: 60_000, golden: false })
    clock.advance(100)
    expect(s.host.last().world.score).toEqual({ host: 0, guest: 0 })
    expect(s.host.last().world.clockMs).toBe(MATCH_MS)
  })
})

describe('startBasketball: stop', () => {
  it('stop cancela los temporizadores y los oyentes', () => {
    const clock = fakeClock()
    const { host } = setup()
    const c = start(host, clock)
    c.stop()
    expect(clock.pending()).toBe(0)
  })
})

describe('startBasketball: prueba larga', () => {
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

  it('60 s por relé con 150 ms de lag y 20 % de pérdida: un solo dueño y mismo marcador al final', () => {
    const rnd = mulberry32(11)
    // Números de tiro (y sus semillas) fijos: la prueba es reproducible.
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    let lossy = true
    host.drop = () => lossy && rnd() < 0.2
    guest.drop = () => lossy && rnd() < 0.2
    start(host, clock)
    start(guest, clock)
    /** Juega «con ganas»: va a por el balón, busca sitio, tira, hace crossover, roba y tapona con algo de azar. */
    const spot = { host: { x: 500, y: 350 }, guest: { x: 500, y: 350 } }
    const holdFor = { host: 0, guest: 0 }
    const play = (s: SideSetup, side: Side) => {
      const v = s.last()?.world
      if (!v) return
      const p = v.players[side]
      const rv = v.players[side === 'host' ? 'guest' : 'host']
      if (rnd() < 0.05) spot[side] = { x: 250 + rnd() * 600, y: 80 + rnd() * (COURT_H - 160) }
      const mine = v.owner === side && !v.shot
      const target = mine ? (v.mustClear === side ? { x: 300, y: p.y } : spot[side]) : v.ball
      let dx = target.x - p.x + (rnd() - 0.5) * 80
      let dy = target.y - p.y + (rnd() - 0.5) * 80
      const len = Math.hypot(dx, dy) || 1
      dx /= len
      dy /= len
      const nearRival = dist(p, rv) < 90
      let shootKey = 0
      if (mine && v.mustClear !== side && dist(p, spot[side]) < 60) {
        // Casi siempre suelta en la franja verde (~500 ms); a veces, al azar.
        if (holdFor[side] <= 0) holdFor[side] = rnd() < 0.7 ? 600 : 200 + rnd() * 600
      }
      if (holdFor[side] > 0) {
        holdFor[side] -= 100
        shootKey = holdFor[side] > 0 ? 1 : 0
      }
      s.keys = {
        moveX: shootKey ? 0 : dx,
        moveY: shootKey ? 0 : dy,
        action1: shootKey,
        dribble: mine && nearRival && rnd() < 0.3 ? 1 : 0,
        steal: !mine && nearRival && rnd() < 0.25 ? 1 : 0,
      }
    }
    let both = 0
    let worst = 0
    for (let t = 0; t < 60_000; t += TICK) {
      if (Math.floor(t / 100) !== Math.floor((t + TICK) / 100)) {
        play(host, 'host')
        play(guest, 'guest')
      }
      clock.advance(TICK)
      const dual = lastOwn(host) === 'host' && lastOwn(guest) === 'guest'
      both = dual ? both + TICK : 0
      worst = Math.max(worst, both)
      if (host.last().world.over) break
    }
    expect(worst).toBeLessThanOrEqual(500)
    // Ha habido juego de verdad: cambios de dueño y al menos un tiro.
    expect(Math.max(...sts(host).map((m) => m.hseq))).toBeGreaterThan(10)
    expect(sts(host).some((m) => m.shot) || sts(guest).some((m) => m.shot)).toBe(true)
    lossy = false
    host.keys = {}
    guest.keys = {}
    clock.advance(3000)
    const hs = host.last().world.score
    expect(guest.last().world.score).toEqual(hs)
    expect(host.last().world.ball.x).toBeGreaterThanOrEqual(0)
    expect(host.last().world.ball.x).toBeLessThanOrEqual(COURT_W)
  })
})

describe('startBasketball: estadísticas y «+2/+3»', () => {
  const rowOf = (r: MatchResult | undefined, label: string) => r!.stats!.rows.find((x) => x.label === label)!
  const lastResult = (s: SideSetup) => s.finish.mock.calls.at(-1)?.[0]
  const lastBasketSeen = (s: SideSetup) => s.views.map((v) => v.lastBasket ?? null)

  it('finish lleva Puntos, Tiros, Acierto y Triples; un triple de 19 a 22 cuenta 1 tiro, 100 % y 1 triple', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock, tripleWorld(19))
    start(guest, clock, tripleWorld(19))
    clock.advance(1000)
    shoot(host, clock)
    clock.advance(3000)
    const r = lastResult(host)
    expect(r!.stats!.rows.map((x) => x.label)).toEqual(['Puntos', 'Tiros', 'Acierto', 'Triples'])
    expect(rowOf(r, 'Puntos')).toMatchObject({ me: '22', opp: '0' })
    expect(rowOf(r, 'Tiros')).toMatchObject({ me: '1', opp: '0' })
    expect(rowOf(r, 'Acierto')).toMatchObject({ me: '100 %', opp: '—' })
    expect(rowOf(r, 'Triples')).toMatchObject({ me: '1', opp: '0' })
    // El invitado ve el mismo tiro del rival, desde su perspectiva.
    const g = lastResult(guest)
    expect(rowOf(g, 'Puntos')).toMatchObject({ me: '0', opp: '22' })
    expect(rowOf(g, 'Tiros')).toMatchObject({ me: '0', opp: '1' })
    expect(rowOf(g, 'Triples')).toMatchObject({ me: '0', opp: '1' })
  })

  it('tras recargar a mitad de partida (12-9) las estadísticas empiezan de cero y son coherentes', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = () =>
      liveWorld((w) => {
        w.clockMs = 500
        w.score = { host: 12, guest: 9 }
        place(w, 'guest', 300, 600)
      })
    start(host, clock, w())
    start(guest, clock, w())
    clock.advance(3000)
    const r = lastResult(host)
    expect(rowOf(r, 'Puntos')).toMatchObject({ me: '12', opp: '9' })
    expect(rowOf(r, 'Tiros')).toMatchObject({ me: '0', opp: '0' })
    expect(rowOf(r, 'Acierto')).toMatchObject({ me: '—', opp: '—' })
    expect(rowOf(r, 'Triples')).toMatchObject({ me: '0', opp: '0' })
    expect(host.views.every((v) => (v.lastBasket ?? null) === null)).toBe(true)
  })

  it('lastBasket sube con un triple (3) y lo ven los dos lados', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock, tripleWorld())
    start(guest, clock, tripleWorld())
    clock.advance(1000)
    shoot(host, clock)
    clock.advance(3000)
    expect(host.last().lastBasket).toEqual({ n: 1, by: 'host', points: 3 })
    expect(guest.last().lastBasket).toEqual({ n: 1, by: 'host', points: 3 })
  })

  it('un invitado que recarga a mitad de partida (3-0) no ve un «+N» falso, pero sí una canasta real después', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    start(guest, clock, liveWorld((w) => place(w, 'guest', 300, 600)))
    clock.advance(100) // primeros fotogramas, aún sin saber nada del anfitrión (0-0 local)
    const hst = (seq: number, score: Record<Side, number>) => ({
      t: 'st', seq, pl: { ...initialWorld().players.host, x: 440, y: 200 }, hseq: 0, own: 'host', ko: 0,
      epoch: 'e1', score, clock: 60_000, golden: false, pause: 0, over: null,
    })
    // Primer st del anfitrión con el marcador real, tras recargar: salta de 0-0 a 3-0 (parece una canasta).
    pair.inject('host', hst(1, { host: 3, guest: 0 }))
    clock.advance(500)
    expect(guest.last().world.score).toEqual({ host: 3, guest: 0 })
    expect(lastBasketSeen(guest).every((b) => b === null)).toBe(true)
    // Una canasta real después (el anfitrión informa 5-0) sí se levanta, con su autor y sus puntos.
    pair.inject('host', hst(2, { host: 5, guest: 0 }))
    clock.advance(200)
    expect(guest.last().lastBasket).toEqual({ n: 1, by: 'host', points: 2 })
    void host
  })
})
