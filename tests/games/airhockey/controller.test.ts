import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, InputAction, MatchResult, MatchSession } from '../../../src/core/contracts'
import { MALLET_R, PUCK_R, START_PAUSE_MS, TABLE_H, TABLE_W, TICK_HZ } from '../../../src/games/airhockey/config'
import { startAirHockey, type View } from '../../../src/games/airhockey/controller'
import { initialWorld, type Side, type Vec, type World } from '../../../src/games/airhockey/physics'
import { createLocalSession } from '../../../src/games/local-session'

const TICK = 1000 / TICK_HZ
const MID = TABLE_H / 2
const GAME: GameModule = { id: 'airhockey', name: 'Air hockey', mode: 'realtime', mount: () => ({ destroy() {} }) }

/** Reloj falso: `advance` dispara los intervalos en orden; `jump` deja pasar el tiempo sin dispararlos (pestaña congelada). */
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
    /** Una sola vez, a los `ms`. */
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
    jump(ms: number) {
      t += ms
      for (const tm of timers.values()) tm.due += ms
    },
    pending: () => timers.size,
  }
}
type Clock = ReturnType<typeof fakeClock>

type SideSetup = {
  session: MatchSession
  aim: Vec
  /** false: aún no ha llegado ningún puntero (InputSource.hasPointer). */
  pointer: boolean
  sent: unknown[]
  /** Instante de cada mensaje de `sent`. */
  sentAt: number[]
  views: View[]
  /** Instante de cada vista de `views`. */
  times: number[]
  finish: ReturnType<typeof vi.fn<(r: MatchResult) => void>>
  /** Si devuelve true, el mensaje se anota en `sent` pero se pierde por el camino. */
  drop?: (d: unknown) => boolean
  last(): View
}

/**
 * Par de lados sobre una sesión local síncrona. Con `latency`, cada mensaje
 * llega `latency` ms después de mandarse (red de pruebas sobre el reloj falso).
 */
function setup(transport: 'p2p' | 'relay' = 'p2p', net: { clock?: Clock; latency?: number } = {}) {
  const pair = createLocalSession(GAME, { sync: true })
  const wrap = (base: MatchSession): SideSetup => {
    const s = {} as SideSetup
    s.aim = { x: 0, y: 0 }
    s.pointer = true
    s.sent = []
    s.sentAt = []
    s.views = []
    s.times = []
    s.finish = vi.fn(base.finish)
    s.session = {
      ...base,
      input: { get: (a: InputAction) => (a === 'aimX' ? s.aim.x : a === 'aimY' ? s.aim.y : 0), hasPointer: () => s.pointer, destroy() {} },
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

const id = (v: Vec): Vec => v

/** Arranca un lado y, salvo `ready: false`, lo marca listo (mesa dibujada). */
function start(s: SideSetup, clock: Clock, world?: World, { ready = true } = {}) {
  const c = startAirHockey(
    s.session,
    id,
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

/** Claves de sessionStorage del anfitrión (matchId de la sesión local). */
const SCORE_KEY = 'ah-score:local-airhockey'
const LIVE_KEY = 'ah-live:local-airhockey'

type Msg = Record<string, unknown>
const ofType = (msgs: unknown[], t: string) => msgs.filter((m) => (m as { t: string }).t === t) as Msg[]
const sts = (s: SideSetup) => ofType(s.sent, 'st') as (Msg & { seq: number; hseq: number; own: Side; p?: Msg; g?: number })[]
/** Vista de `s` en el instante `t` (la última anterior o igual). */
const viewAt = (s: SideSetup, t: number) => {
  let i = s.times.length - 1
  while (i > 0 && s.times[i] > t + 1e-6) i--
  return s.views[i]
}
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)

const HI = { t: 'hi', ts: 0 }
/** st del invitado tal como viaja por la red. */
const guestSt = (seq: number, m: Vec, extra: Msg = {}) => ({ t: 'st', seq, m, hseq: 0, own: 'host', ...extra })
/** st del anfitrión tal como viaja por la red. */
const hostSt = (seq: number, epoch: string, extra: Msg = {}) => ({
  t: 'st',
  seq,
  m: { x: TABLE_W / 2, y: TABLE_H - 135 },
  hseq: 0,
  own: 'host',
  epoch,
  score: { host: 0, guest: 0 },
  pauseMs: 0,
  over: null,
  ...extra,
})
/** Mundo sin pausa con el disco donde se pida. */
const liveWorld = (puck: World['puck'], score?: World['score']) => {
  const w = initialWorld()
  w.pauseMs = 0
  w.puck = puck
  if (score) w.score = score
  return w
}

describe('startAirHockey: envío y mazos', () => {
  it.each([
    ['p2p', 2],
    ['relay', 4],
  ] as const)('con transporte %s cada lado manda un st cada %i ticks', (transport, every) => {
    const clock = fakeClock()
    const { pair, host, guest } = setup(transport)
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(TICK * 24 + 1)
    expect(host.last().world.tick).toBe(24)
    expect(sts(host)).toHaveLength(24 / every)
    expect(host.last().transport).toBe(transport)
    expect(host.last().mySide).toBe('host')
    start(guest, clock)
    pair.inject('host', HI)
    const n = sts(guest).length
    clock.advance(TICK * 24 + 1)
    expect(sts(guest).length - n).toBe(24 / every)
    expect(guest.last().mySide).toBe('guest')
  })

  it('los st llevan coordenadas y velocidades a 1 decimal', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, liveWorld({ x: 250, y: 700, vx: 333.333, vy: -7.777 }))
    host.aim = { x: 123.456, y: 789.123 }
    pair.inject('guest', HI)
    clock.advance(500)
    const msgs = sts(host)
    expect(msgs.length).toBeGreaterThan(5)
    const oneDecimal = (v: number) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9
    for (const s of msgs) {
      const m = s.m as Record<string, number>
      const p = s.p as Record<string, number>
      expect(Object.keys(p).sort()).toEqual(['vx', 'vy', 'x', 'y'])
      for (const v of [m.x, m.y, p.x, p.y, p.vx, p.vy]) expect(oneDecimal(v)).toBe(true)
    }
  })

  it('descarta un st con seq menor o igual al último aplicado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', guestSt(10, { x: 100, y: 200 }))
    clock.advance(500)
    pair.inject('guest', guestSt(9, { x: 400, y: 300 })) // antiguo, llega tarde
    pair.inject('guest', guestSt(10, { x: 400, y: 300 })) // repetido
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(100)
    pair.inject('guest', guestSt(11, { x: 400, y: 300 }))
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
  })

  it('un seq muy por debajo del último (más de 1 000 000) es un reinicio del rival y se acepta', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', guestSt(5_000_000, { x: 100, y: 200 }))
    clock.advance(500)
    pair.inject('guest', guestSt(10, { x: 400, y: 300 }))
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
    pair.inject('guest', guestSt(9, { x: 100, y: 300 }))
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
  })

  it('cada lado numera sus st con un seq creciente', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    clock.advance(500)
    for (const s of [host, guest]) {
      const seqs = sts(s).map((m) => m.seq)
      expect(seqs.length).toBeGreaterThan(5)
      for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
    }
  })

  it('el mazo de cada uno se ve en la mesa del otro', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    guest.aim = { x: 100, y: 200 }
    host.aim = { x: 400, y: 700 }
    start(host, clock)
    start(guest, clock)
    clock.advance(1000)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(100)
    expect(host.last().world.mallets.guest.y).toBeCloseTo(200)
    expect(guest.last().world.mallets.host.x).toBeCloseTo(400)
    expect(guest.last().world.mallets.host.y).toBeCloseTo(700)
  })

  it('el mazo del invitado nunca entra en la mitad del anfitrión, aunque mande y = TABLE_H', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    guest.aim = { x: TABLE_W / 2, y: TABLE_H }
    start(host, clock)
    start(guest, clock)
    clock.advance(500)
    // El invitado ya recorta antes de enviar…
    const msgs = sts(guest)
    expect(msgs.length).toBeGreaterThan(0)
    for (const m of msgs) expect((m.m as Vec).y).toBeLessThanOrEqual(MID - MALLET_R)
    // …y el anfitrión vuelve a recortar lo que llega, aunque sea un mensaje manipulado.
    pair.inject('guest', guestSt(1e12, { x: TABLE_W / 2, y: TABLE_H }))
    for (let i = 0; i < 60; i++) {
      clock.advance(TICK)
      expect(host.last().world.mallets.guest.y).toBeLessThanOrEqual(MID - MALLET_R + 1e-9)
    }
  })

  it.each([
    ['p2p', 50],
    ['relay', 100],
  ] as const)('con transporte %s el mazo rival se dibuja interpolado con %i ms de retraso', (transport, delay) => {
    const clock = fakeClock()
    const { pair, host } = setup(transport, { clock })
    start(host, clock)
    pair.inject('guest', guestSt(1, { x: 100, y: 200 }))
    clock.advance(500)
    const t0 = clock.now()
    pair.inject('guest', guestSt(2, { x: 100, y: 200 }))
    clock.advance(100)
    pair.inject('guest', guestSt(3, { x: 300, y: 200 }))
    clock.advance(300)
    // Recibido: 100 en t0 y 300 en t0 + 100. Se dibuja lo que valía `delay` ms antes,
    // en línea recta entre las dos.
    let checked = 0
    let between = 0
    host.times.forEach((t, i) => {
      // (El tick que cae justo en t0 + 100 se dibujó antes de recibir la segunda.)
      if (t <= t0 + 100 + 1e-6) return
      const at = t - delay
      const want = at >= t0 + 100 ? 300 : 100 + 2 * (at - t0)
      if (want > 100 && want < 300) between++
      expect(host.views[i].world.mallets.guest.x).toBeCloseTo(want, 5)
      checked++
    })
    expect(checked).toBeGreaterThan(10)
    expect(between).toBeGreaterThanOrEqual(2)
  })

  it('cada lado mueve su mazo en local sin esperar a la red (150 ms de lag)', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: 150 })
    guest.aim = { x: TABLE_W / 2, y: 135 }
    start(host, clock)
    start(guest, clock)
    clock.advance(400)
    guest.aim = { x: 120, y: 150 }
    clock.advance(100)
    expect(guest.last().world.mallets.guest).toMatchObject({ x: 120, y: 150 })
    // El anfitrión aún no lo ha visto.
    expect(host.last().world.mallets.guest.x).toBeGreaterThan(200)
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(120)
  })

  it('si el bucle se retrasa, da como mucho 5 pasos fijos y descarta el resto', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(TICK * 10 + 1)
    const t0 = host.last().world.tick
    clock.jump(1000)
    clock.advance(TICK)
    expect(host.last().world.tick - t0).toBe(5)
    clock.advance(TICK)
    expect(host.last().world.tick - t0).toBe(6)
  })

  it('sin mensajes del rival durante 3000 ms espera y no avanza; con un "hi" sigue', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(2900)
    expect(host.last().waiting).toBe(false)
    clock.advance(200)
    expect(host.last().waiting).toBe(true)
    const frozen = host.last().world.tick
    clock.advance(1000)
    expect(host.last().waiting).toBe(true)
    expect(host.last().world.tick).toBe(frozen)
    pair.inject('guest', HI)
    clock.advance(TICK * 6 + 1)
    expect(host.last().waiting).toBe(false)
    // Sigue al ritmo normal, sin recuperar el tiempo en pausa.
    expect(host.last().world.tick - frozen).toBe(6)
  })

  it('el invitado también marca la espera si el anfitrión calla', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    clock.advance(3100)
    expect(guest.last().waiting).toBe(true)
    pair.inject('host', HI)
    clock.advance(TICK)
    expect(guest.last().waiting).toBe(false)
  })
})

describe('startAirHockey: latencia', () => {
  it('rtt medido con hi/ho: cada uno contesta un "hi" con un "ho" del mismo ts, y hay un "hi" extra a los 200 ms', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: 100 })
    start(host, clock)
    start(guest, clock)
    clock.advance(1100)
    const his = ofType(host.sent, 'hi')
    expect(his.map((m) => m.ts)).toEqual([0, 200, 1000])
    const hos = guest.sent.map((m, i) => ({ m: m as Msg, at: guest.sentAt[i] })).filter((x) => x.m.t === 'ho')
    expect(hos.map((x) => x.m.ts)).toEqual([0, 200, 1000])
    // Se contesta en el acto, al llegar el "hi" (100 ms de red).
    expect(hos.map((x) => x.at)).toEqual([100, 300, 1100])
  })

  it('el View lleva rttMs: null hasta la primera medida y luego la media móvil de la ida y vuelta', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: 50 })
    start(host, clock)
    start(guest, clock)
    clock.advance(50)
    expect(host.last().rttMs).toBeNull()
    clock.advance(60) // el "ho" del "hi" de 0 ms llega a los 100 ms
    expect(host.last().rttMs).toBe(100)
    expect(guest.last().rttMs).toBe(100)
  })

  it.each([50, 150])('traspaso al cruzar el centro: el otro lado pasa a ser dueño y lo adelanta por la latencia (%i ms)', (lag) => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency: lag })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 250, y: 650, vx: 0, vy: -500 }))
    start(guest, clock)
    clock.advance(1000)
    // El anfitrión cede el disco al cruzar: hseq 1, dueño el invitado y el disco completo.
    const i = sts(host).findIndex((m) => m.hseq === 1)
    expect(i).toBeGreaterThan(0)
    const handoff = sts(host)[i]
    expect(handoff.own).toBe('guest')
    expect(handoff.p).toBeDefined()
    expect((handoff.p as Vec).y).toBeLessThan(MID)
    expect(sts(host)[i - 1]).toMatchObject({ hseq: 0, own: 'host' })
    const t0 = host.sentAt[host.sent.indexOf(handoff)]
    // A los 2 ticks de recibirlo, los dos ven el disco en el mismo sitio: el invitado
    // lo ha adelantado lo que tardó en llegar (sin eso iría `lag` ms por detrás).
    const t = t0 + lag + 2 * TICK
    const g = viewAt(guest, t).world.puck
    const h = viewAt(host, t).world.puck
    expect(Math.abs(g.y - h.y)).toBeLessThan(12)
    // Desde entonces el invitado manda el disco y el anfitrión deja de mandarlo.
    const gTook = sts(guest).find((m) => m.hseq === 1)!
    expect(gTook).toMatchObject({ own: 'guest' })
    expect(gTook.p).toBeDefined()
    const ackAt = guest.sentAt[guest.sent.indexOf(gTook)] + lag
    host.sent.forEach((m, k) => {
      const s = m as Msg
      if (s.t === 'st' && s.hseq === 1 && host.sentAt[k] > ackAt) expect(s.p).toBeUndefined()
    })
  })

  it.each(['p2p', 'relay'] as const)('el invitado golpea el disco en su mitad con su mazo local aunque haya 150 ms de lag (%s)', (transport) => {
    const clock = fakeClock()
    const { host, guest } = setup(transport, { clock, latency: 150 })
    guest.aim = { x: 250, y: 200 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 250, y: 650, vx: 0, vy: -700 }))
    start(guest, clock)
    clock.advance(3000)
    // En la vista del invitado el disco nunca se mete en su mazo…
    for (const v of guest.views) expect(dist(v.world.puck, v.world.mallets.guest)).toBeGreaterThanOrEqual(PUCK_R + MALLET_R - 2)
    // …y rebota en él: baja de y = 300 y luego vuelve a la mitad del anfitrión.
    const gy = guest.views.map((v) => v.world.puck.y)
    const lowest = gy.indexOf(Math.min(...gy))
    expect(gy[lowest]).toBeLessThan(300)
    expect(gy[lowest]).toBeGreaterThan(200)
    expect(Math.max(...gy.slice(lowest))).toBeGreaterThan(MID + 50)
    // El anfitrión también lo ve volver.
    const hy = host.views.map((v) => v.world.puck.y)
    const hLowest = hy.indexOf(Math.min(...hy))
    expect(hy[hLowest]).toBeLessThan(MID)
    expect(Math.max(...hy.slice(hLowest))).toBeGreaterThan(MID + 50)
    // El golpe lo calculó el invitado.
    expect(sts(guest).some((m) => m.own === 'guest' && m.p)).toBe(true)
  })

  it.each([150, 75])('defendiendo junto al centro con relé y %i ms de lag, el disco dibujado no atraviesa mi mazo ni salta', (lag) => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: lag })
    const near = MID - MALLET_R - 30
    guest.aim = { x: 120, y: near }
    host.aim = { x: 400, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 120, y: 800, vx: 0, vy: -1100 }))
    start(guest, clock)
    clock.advance(2000)
    // Desde que el invitado sabe del disco (y su mazo ya está en su sitio).
    const from = guest.times.findIndex((t) => t >= 2 * lag + 120)
    const vs = guest.views.slice(from)
    let minD = Infinity
    for (let i = 0; i < vs.length; i++) {
      minD = Math.min(minD, dist(vs[i].world.puck, vs[i].world.mallets.guest))
      if (i === 0) continue
      expect(dist(vs[i].world.puck, vs[i - 1].world.puck)).toBeLessThanOrEqual(40)
      // Al tomar el disco no se adelantan los mazos de golpe.
      expect(dist(vs[i].world.mallets.guest, vs[i - 1].world.mallets.guest)).toBeLessThanOrEqual(2200 / TICK_HZ + 1e-6)
    }
    expect(minD).toBeGreaterThanOrEqual(PUCK_R + MALLET_R - 2)
    // Y rebota: vuelve a la mitad del anfitrión.
    const ys = vs.map((v) => v.world.puck.y)
    const crossed = ys.findIndex((y) => y < MID)
    expect(crossed).toBeGreaterThan(0)
    expect(Math.max(...ys.slice(crossed))).toBeGreaterThan(MID + 100)
  })

  it('traspaso perdido: se repite hasta que el otro lo confirma', () => {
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
    guest.aim = { x: 60, y: 60 }
    start(host, clock, liveWorld({ x: 250, y: 600, vx: 200, vy: -400 }))
    start(guest, clock)
    clock.advance(1500)
    expect(dropped).toBe(1)
    const repeats = sts(host).filter((m) => m.hseq === 1 && m.p)
    expect(repeats.length).toBeGreaterThanOrEqual(2)
    // Se repite el mismo estado de traspaso, con la edad que lleva.
    expect(repeats[1].p).toEqual(repeats[0].p)
    expect(repeats[0].age).toBe(0)
    expect(repeats[1].age).toBeGreaterThan(0)
    const took = sts(guest).find((m) => m.hseq === 1)!
    expect(took).toMatchObject({ own: 'guest' })
    expect(took.p).toBeDefined()
    // Lo adelanta también por esa edad: los dos lo ven en el mismo sitio.
    const t = guest.sentAt[guest.sent.indexOf(took)]
    expect(Math.abs(viewAt(guest, t).world.puck.y - viewAt(host, t).world.puck.y)).toBeLessThan(12)
    // Confirmado (el anfitrión ve hseq 1 en el invitado), deja de repetirlo.
    const ackAt = guest.sentAt[guest.sent.indexOf(took)] + 20
    host.sent.forEach((m, k) => {
      const s = m as Msg
      if (s.t === 'st' && s.hseq === 1 && host.sentAt[k] > ackAt) expect(s.p).toBeUndefined()
    })
  })
})

describe('startAirHockey: goles', () => {
  it('gol en la portería de arriba: el invitado lo ve antes de la confirmación y cuenta una vez aunque el aviso se repita', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup('p2p', { clock, latency: 150 })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 250, y: 600, vx: 0, vy: -1000 }))
    start(guest, clock)
    clock.advance(3000)
    // El invitado lo ve en su marcador al instante; el anfitrión, cuando le llega el aviso.
    const k = guest.views.findIndex((v) => v.world.score.host === 1)
    expect(k).toBeGreaterThan(0)
    expect(viewAt(host, guest.times[k]).world.score.host).toBe(0)
    // El aviso viaja en varios st seguidos, siempre con el mismo gseq.
    const withG = sts(guest).filter((m) => m.g !== undefined)
    expect(withG.length).toBeGreaterThanOrEqual(2)
    expect(new Set(withG.map((m) => m.g)).size).toBe(1)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    // Confirmado, ya no se manda.
    expect(sts(guest).at(-1)!.g).toBeUndefined()
    // Un aviso repetido muy tarde no vuelve a contar.
    pair.inject('guest', { ...withG[0], seq: Math.max(...sts(guest).map((m) => m.seq)) + 1 })
    clock.advance(1000)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    // Saca el que encaja: el invitado, con el disco en su mitad.
    expect(sts(guest).at(-1)).toMatchObject({ own: 'guest' })
    expect((sts(guest).at(-1)!.p as Vec).y).toBeLessThan(MID)
  })

  it('gol en la portería de abajo: lo cuenta el anfitrión y lo ve el invitado', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.aim = { x: 60, y: MID + 60 }
    start(host, clock, liveWorld({ x: 250, y: 800, vx: 0, vy: 1000 }))
    start(guest, clock)
    clock.advance(1000)
    expect(host.last().world.score).toEqual({ host: 0, guest: 1 })
    expect(guest.last().world.score).toEqual({ host: 0, guest: 1 })
    expect(sts(host).at(-1)).toMatchObject({ own: 'host', score: { host: 0, guest: 1 } })
  })
})

describe('startAirHockey: arranque cuando los dos están listos', () => {
  it('el anfitrión empieza en espera y no simula hasta el primer mensaje del invitado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    clock.advance(1000)
    expect(host.last().waiting).toBe(true)
    expect(host.last().world.tick).toBe(0)
    expect(sts(host)).toHaveLength(0)
    pair.inject('guest', HI)
    clock.advance(TICK + 1)
    expect(host.last().waiting).toBe(false)
    expect(host.last().world.tick).toBe(1)
  })

  it('ningún lado manda nada antes de ready()', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock, undefined, { ready: false })
    start(guest, clock, undefined, { ready: false })
    clock.advance(3000)
    expect(host.sent).toEqual([])
    expect(guest.sent).toEqual([])
  })

  it('la pausa de salida cuenta desde que los dos están listos', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h = start(host, clock, undefined, { ready: false })
    const g = start(guest, clock, undefined, { ready: false })
    clock.advance(500)
    h.ready()
    clock.advance(2000) // el invitado tarda en cargar la mesa
    expect(host.last().world.tick).toBe(0)
    g.ready()
    clock.advance(START_PAUSE_MS - 100)
    expect(host.last().world.pauseMs).toBeGreaterThan(0)
    clock.advance(200)
    expect(host.last().world.pauseMs).toBe(0)
  })
})

describe('startAirHockey: antes del primer movimiento del puntero', () => {
  it('los dos mazos se quedan en su posición inicial y no en la esquina', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pointer = false
    guest.pointer = false
    start(host, clock)
    start(guest, clock)
    clock.advance(1000)
    const home = initialWorld().mallets
    expect(host.last().world.mallets.host).toMatchObject({ x: home.host.x, y: home.host.y })
    expect(host.last().world.mallets.guest.x).toBeCloseTo(home.guest.x)
    expect(host.last().world.mallets.guest.y).toBeCloseTo(home.guest.y)
    expect(guest.last().world.mallets.guest).toMatchObject({ x: home.guest.x, y: home.guest.y })
    // Con el primer movimiento ya sigue al puntero.
    host.pointer = true
    host.aim = { x: 100, y: 800 }
    clock.advance(500)
    expect(host.last().world.mallets.host.x).toBeCloseTo(100)
  })
})

describe('startAirHockey: fin de partida', () => {
  it('con 6-0 y un gol del anfitrión, los dos llaman a finish una vez con el mismo marcador', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    guest.aim = { x: 0, y: 0 }
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }, { host: 6, guest: 0 }))
    start(guest, clock)
    clock.advance(2000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith({ winner: 'me', score: '7-0', stats: expect.anything() })
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '7-0', stats: expect.anything() })
    expect(host.last().world.over).toBe('host')
    expect(guest.last().world.over).toBe('host')
    // El anfitrión mandó varios st finales con over.
    expect(sts(host).filter((s) => s.over === 'host').length).toBeGreaterThan(1)
  })
})

describe('startAirHockey: reenvío del final', () => {
  /** 2-6 y el disco entrando en la portería del anfitrión: gana el invitado. */
  const overWorld = () => {
    const w = liveWorld({ x: TABLE_W / 2, y: TABLE_H - 40, vx: 0, vy: 1200 }, { host: 2, guest: 6 })
    w.mallets.host = { x: TABLE_W - MALLET_R, y: TABLE_H - MALLET_R, vx: 0, vy: 0 }
    return w
  }
  const overSts = (s: SideSetup) => sts(s).filter((m) => m.over !== null && m.over !== undefined).length

  it('aunque se pierdan los primeros st con over, el invitado acaba llamando a finish una vez', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    let dropped = 0
    host.drop = (d) => {
      const m = d as Msg
      if (m.t === 'st' && m.over && dropped < 30) {
        dropped++
        return true
      }
      return false
    }
    host.aim = { x: TABLE_W, y: TABLE_H }
    start(host, clock, overWorld())
    start(guest, clock)
    clock.advance(5000)
    expect(dropped).toBe(30)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'me', score: '2-7', stats: expect.anything() })
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '2-7', stats: expect.anything() })
  })

  it('tras over reenvía el st final con cada "hi" hasta stop()', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    host.aim = { x: TABLE_W, y: TABLE_H }
    const h = start(host, clock, overWorld())
    pair.inject('guest', HI)
    clock.advance(500)
    expect(host.last().world.over).toBe('guest')
    const n0 = overSts(host)
    clock.advance(3000)
    expect(overSts(host) - n0).toBe(3)
    h.stop()
    clock.advance(3000)
    expect(overSts(host) - n0).toBe(3)
  })

  it('tras over responde con el st final a un st o un "hi" del invitado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    host.aim = { x: TABLE_W, y: TABLE_H }
    start(host, clock, overWorld())
    pair.inject('guest', HI)
    clock.advance(500)
    const n0 = overSts(host)
    pair.inject('guest', HI)
    expect(overSts(host)).toBe(n0 + 1)
    pair.inject('guest', guestSt(1, { x: 100, y: 100 }))
    expect(overSts(host)).toBe(n0 + 2)
  })
})

describe('startAirHockey: el invitado termina al ver el final', () => {
  it('llama a finish una vez, después de dibujar el over', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    guest.session.finish = vi.fn(() => expect(guest.last().world.over).toBe('host'))
    start(guest, clock)
    clock.advance(TICK)
    pair.inject('host', hostSt(1, 'e1', { score: { host: 6, guest: 3 } }))
    clock.advance(TICK)
    expect(guest.last().world.score).toEqual({ host: 6, guest: 3 })
    pair.inject('host', hostSt(2, 'e1', { score: { host: 7, guest: 3 }, over: 'host' }))
    pair.inject('host', hostSt(3, 'e1', { score: { host: 7, guest: 3 }, over: 'host' }))
    expect(guest.session.finish).not.toHaveBeenCalled()
    clock.advance(TICK)
    expect(guest.last().world.over).toBe('host')
    expect(guest.last().world.score).toEqual({ host: 7, guest: 3 })
    expect(guest.session.finish).toHaveBeenCalledTimes(1)
    expect(guest.session.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '7-3', stats: expect.anything() })
    clock.advance(2000)
    expect(guest.session.finish).toHaveBeenCalledTimes(1)
  })
})

describe('startAirHockey: recargas a mitad de punto', () => {
  /** Recargar un lado: el controlador viejo se para y arranca uno nuevo con la misma sesión. */
  const reload = (s: SideSetup, old: { stop(): void }, clock: Clock, world?: World) => {
    old.stop()
    // Tras recargar, Date.now() va por delante de los seq ya mandados.
    const later = Date.now() + 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    s.sent.length = 0
    s.sentAt.length = 0
    s.views.length = 0
    s.times.length = 0
    return start(s, clock, world)
  }

  it('recarga del invitado con el disco en la mitad del anfitrión: adopta su estado y el juego sigue', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 250, y: 700, vx: 0, vy: -350 }))
    const g1 = start(guest, clock)
    clock.advance(400)
    expect(host.last().world.puck.y).toBeGreaterThan(MID)
    reload(guest, g1, clock)
    clock.advance(2 * TICK)
    expect(dist(guest.last().world.puck, host.last().world.puck)).toBeLessThan(5)
    clock.advance(3000)
    // El disco cruzó y el invitado nuevo pasó a ser su dueño.
    expect(sts(guest).some((m) => m.own === 'guest' && m.p)).toBe(true)
    expect(guest.last().waiting).toBe(false)
    expect(host.last().waiting).toBe(false)
    expect(dist(guest.last().world.puck, host.last().world.puck)).toBeLessThan(5)
  })

  it('recarga del invitado siendo dueño del disco: lo retoma y nadie se queda esperando un traspaso', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    start(host, clock, liveWorld({ x: 250, y: 600, vx: 300, vy: -300 }))
    const g1 = start(guest, clock)
    clock.advance(800)
    expect(sts(guest).at(-1)).toMatchObject({ own: 'guest' })
    reload(guest, g1, clock)
    clock.advance(200)
    const last = sts(guest).at(-1)!
    expect(last.own).toBe('guest')
    expect(last.p).toBeDefined()
    expect(dist(guest.last().world.puck, host.last().world.puck)).toBeLessThan(5)
    // El historial es viejo: saca desde su mitad con la pausa de salida y luego se juega.
    expect((last.p as Vec).y).toBeLessThan(MID)
    clock.advance(START_PAUSE_MS)
    expect(guest.last().waiting).toBe(false)
    expect(host.last().waiting).toBe(false)
  })

  it('un gol de arriba sin confirmar sobrevive a una recarga del invitado y cuenta una vez', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    // Los avisos del gol se pierden hasta la recarga.
    let cut = true
    guest.drop = (d) => cut && (d as Msg).g !== undefined
    start(host, clock, liveWorld({ x: 250, y: 600, vx: 0, vy: -1000 }))
    const g1 = start(guest, clock)
    clock.advance(1000)
    const lost = sts(guest).filter((m) => m.g !== undefined)
    expect(lost.length).toBeGreaterThan(0)
    expect(host.last().world.score.host).toBe(0)
    cut = false
    reload(guest, g1, clock)
    expect(guest.last()?.world.score.host ?? 1).toBe(1)
    clock.advance(1000)
    const resent = sts(guest).filter((m) => m.g !== undefined)
    expect(resent.length).toBeGreaterThan(0)
    expect(resent[0].g).toBe(lost[0].g)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(guest.last().world.score).toEqual({ host: 1, guest: 0 })
    expect(sessionStorage.getItem('ah-pg:local-airhockey')).toBeNull()
  })

  it('recarga del anfitrión con el disco en la mitad del invitado: adopta el estado del invitado', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    guest.aim = { x: 60, y: 60 }
    host.aim = { x: 60, y: TABLE_H - 60 }
    const h1 = start(host, clock, liveWorld({ x: 250, y: 600, vx: 300, vy: -300 }))
    start(guest, clock)
    clock.advance(800)
    expect(sts(host).at(-1)).toMatchObject({ own: 'guest' })
    reload(host, h1, clock)
    clock.advance(200)
    // El anfitrión nuevo no se queda el disco: lo manda el invitado.
    expect(sts(host).at(-1)).toMatchObject({ own: 'guest' })
    expect(sts(host).at(-1)!.p).toBeUndefined()
    expect(dist(guest.last().world.puck, host.last().world.puck)).toBeLessThan(5)
  })
})

describe('startAirHockey: recarga del anfitrión y marcador', () => {
  const midGame = () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.tick = 5000
    w.score = { host: 2, guest: 1 }
    return w
  }

  it('recarga del anfitrión: el invitado sigue con el anfitrión recargado y resume conserva el marcador', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h1 = start(host, clock, midGame())
    start(guest, clock)
    clock.advance(1000)
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    const epochs1 = new Set(sts(host).map((s) => s.epoch))
    expect(epochs1.size).toBe(1)
    // Recarga: el controlador viejo se para y arranca uno nuevo desde initialWorld().
    h1.stop()
    host.sent.length = 0
    start(host, clock)
    clock.advance(2000)
    const epochs2 = new Set(sts(host).map((s) => s.epoch))
    expect(epochs2.size).toBe(1)
    expect([...epochs2][0]).not.toBe([...epochs1][0])
    expect(ofType(guest.sent, 'resume')[0]).toMatchObject({ score: { host: 2, guest: 1 } })
    expect(host.last().world.score).toEqual({ host: 2, guest: 1 })
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    // El invitado no se ha quedado esperando.
    expect(guest.last().waiting).toBe(false)
    expect(host.last().waiting).toBe(false)
  })

  it('al adoptar el marcador coloca el disco en el centro con la pausa de salida', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, liveWorld({ x: 100, y: 600, vx: 0, vy: 0 }))
    pair.inject('guest', HI)
    clock.advance(100)
    pair.inject('guest', { t: 'resume', score: { host: 3, guest: 4 } })
    clock.advance(TICK + 1)
    const v = host.last().world
    expect(v.score).toEqual({ host: 3, guest: 4 })
    expect(v.puck).toMatchObject({ x: TABLE_W / 2, y: TABLE_H / 2, vx: 0, vy: 0 })
    expect(v.pauseMs).toBeGreaterThan(START_PAUSE_MS - 3 * TICK)
  })

  it.each([
    ['un gol de más', { host: 7, guest: 0 }],
    ['no enteros', { host: 1.5, guest: 0 }],
    ['negativos', { host: -1, guest: 0 }],
  ])('ignora un resume inválido (%s)', (_n, score) => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(100)
    pair.inject('guest', { t: 'resume', score })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 0 })
  })

  it('ignora un resume que llega pasados 15 s desde ready()', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    clock.advance(15_000)
    pair.inject('guest', { t: 'resume', score: { host: 2, guest: 1 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 0 })
  })

  it('los 15 s cuentan desde ready(), no desde la construcción', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    const h = start(host, clock, undefined, { ready: false })
    clock.advance(20_000)
    h.ready()
    clock.advance(1000)
    pair.inject('guest', { t: 'resume', score: { host: 2, guest: 1 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 2, guest: 1 })
  })

  it('una partida nueva (sin marca ah-live) ignora un resume 0-6', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(100)
    pair.inject('guest', { t: 'resume', score: { host: 0, guest: 6 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 0 })
    expect(sessionStorage.getItem(LIVE_KEY)).not.toBeNull()
  })

  it('una recarga con marcador guardado arranca con ese marcador e ignora el resume', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    sessionStorage.setItem(SCORE_KEY, JSON.stringify({ host: 3, guest: 2 }))
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', HI)
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 3, guest: 2 })
    pair.inject('guest', { t: 'resume', score: { host: 0, guest: 6 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 3, guest: 2 })
  })

  it('guarda el marcador en cada gol y borra las claves al terminar', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    host.aim = { x: TABLE_W, y: TABLE_H }
    const intoBottom = () => ({ x: TABLE_W / 2, y: TABLE_H - 40, vx: 0, vy: 1200 })
    start(host, clock, liveWorld(intoBottom(), { host: 2, guest: 5 }))
    pair.inject('guest', HI)
    clock.advance(500)
    expect(JSON.parse(sessionStorage.getItem(SCORE_KEY)!)).toEqual({ host: 2, guest: 6 })
    sessionStorage.removeItem(SCORE_KEY)
    const { pair: p2, host: h2 } = setup()
    h2.aim = { x: TABLE_W, y: TABLE_H }
    start(h2, clock, liveWorld(intoBottom(), { host: 2, guest: 6 }))
    p2.inject('guest', HI)
    clock.advance(500)
    expect(h2.last().world.over).toBe('guest')
    expect(sessionStorage.getItem(SCORE_KEY)).toBeNull()
    expect(sessionStorage.getItem(LIVE_KEY)).toBeNull()
  })

  it('ignora un resume si ya ha habido goles desde que arrancó', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    host.aim = { x: TABLE_W, y: TABLE_H }
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: TABLE_H - 40, vx: 0, vy: 1200 }))
    pair.inject('guest', HI)
    clock.advance(500)
    expect(host.last().world.score).toEqual({ host: 0, guest: 1 })
    pair.inject('guest', { t: 'resume', score: { host: 3, guest: 3 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 0, guest: 1 })
  })

  it('un st tardío del epoch anterior no vuelve a cambiar de epoch', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    pair.inject('host', hostSt(900, 'viejo', { score: { host: 3, guest: 0 } }))
    clock.advance(200)
    pair.inject('host', hostSt(1000, 'nuevo'))
    expect(ofType(guest.sent, 'resume')).toHaveLength(1)
    pair.inject('host', hostSt(901, 'viejo', { score: { host: 3, guest: 0 } }))
    pair.inject('host', hostSt(1001, 'nuevo'))
    clock.advance(300)
    expect(ofType(guest.sent, 'resume')).toHaveLength(1)
    expect(guest.last().world.score).toEqual({ host: 0, guest: 0 })
  })
})

describe('startAirHockey: pestaña oculta', () => {
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  afterEach(() => setHidden(false))

  it('el invitado oculto deja de mandar, y el anfitrión pasa a esperar', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    clock.advance(1000)
    expect(host.last().waiting).toBe(false)
    setHidden(true)
    const n = guest.sent.length
    clock.advance(4000)
    expect(guest.sent.length).toBe(n)
    expect(host.last().waiting).toBe(true)
    const frozen = host.last().world.tick
    clock.advance(500)
    expect(host.last().world.tick).toBe(frozen)
    setHidden(false)
    clock.advance(1100)
    expect(sts({ ...guest, sent: guest.sent.slice(n) }).length).toBeGreaterThan(0)
    expect(host.last().waiting).toBe(false)
    expect(host.last().world.tick).toBeGreaterThan(frozen)
  })

  it('el anfitrión oculto pausa la simulación y deja de mandar "hi"; el invitado ve la espera', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    clock.advance(1000)
    setHidden(true)
    const tick = host.last().world.tick
    const n = host.sent.length
    clock.advance(4000)
    expect(host.last().world.tick).toBe(tick)
    expect(host.sent.length).toBe(n)
    expect(guest.last().waiting).toBe(true)
    setHidden(false)
    clock.advance(1100)
    expect(host.last().world.tick).toBeGreaterThan(tick)
    expect(guest.last().waiting).toBe(false)
  })

  it('al ocultar la pestaña, el dueño manda el disco parado y el otro lo deja quieto', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.aim = { x: 60, y: TABLE_H - 60 }
    guest.aim = { x: 60, y: 60 }
    start(host, clock, liveWorld({ x: 250, y: 700, vx: 200, vy: 100 }))
    start(guest, clock)
    clock.advance(500)
    setHidden(true)
    const last = sts(host).at(-1)!
    expect(last.own).toBe('host')
    expect(last.p).toMatchObject({ vx: 0, vy: 0 })
    setHidden(false)
    // El invitado, sin más noticias del dueño, deja el disco donde le dijeron.
    const { host: h2, guest: g2, pair: p2 } = setup()
    void h2
    start(g2, clock)
    p2.inject('host', hostSt(1, 'e1', { p: { x: 250, y: 700, vx: 0, vy: 0 } }))
    clock.advance(500)
    expect(g2.last().world.puck).toMatchObject({ x: 250, y: 700 })
  })
})

describe('startAirHockey: stop', () => {
  it('cancela los temporizadores y los oyentes', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    const h = start(host, clock)
    const g = start(guest, clock)
    clock.advance(200)
    h.stop()
    g.stop()
    expect(clock.pending()).toBe(0)
    const views = guest.views.length
    pair.inject('host', hostSt(1e12, 'e1', { over: 'host', score: { host: 7, guest: 0 } }))
    pair.inject('guest', guestSt(1e12, { x: 1, y: 1 }))
    clock.advance(1000)
    expect(guest.views.length).toBe(views)
    expect(guest.finish).not.toHaveBeenCalled()
    expect(host.finish).not.toHaveBeenCalled()
    expect(host.sent.length + guest.sent.length).toBeGreaterThan(0)
    const sent = host.sent.length + guest.sent.length
    h.stop()
    clock.advance(1000)
    expect(host.sent.length + guest.sent.length).toBe(sent)
  })
})

describe('startAirHockey: estadísticas', () => {
  const rowsOf = (s: { finish: { mock: { calls: [MatchResult][] } } }) => s.finish.mock.calls[0][0].stats!.rows
  const get = (rows: { label: string; me: string; opp: string }[], l: string) => rows.find((r) => r.label === l)!

  it('cuenta mis golpes y la velocidad máx. tras el golpe, y el gol final', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    // Disco quieto sobre mi mazo en mi mitad: el mazo lo golpea al ir hacia él.
    const w = liveWorld({ x: TABLE_W / 2, y: TABLE_H - 0.15 * TABLE_H - 60, vx: 0, vy: 0 }, { host: 6, guest: 0 })
    start(host, clock, w)
    start(guest, clock)
    host.aim = { x: TABLE_W / 2, y: TABLE_H - 0.15 * TABLE_H - 200 }
    clock.advance(3000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    const rows = rowsOf(host)
    expect(get(rows, 'Goles')).toMatchObject({ me: '7', opp: '0' })
    expect(Number(get(rows, 'Golpes').me)).toBeGreaterThanOrEqual(7)
    expect(get(rows, 'Velocidad máx.').me).toMatch(/^[1-9]\d* u\/s$/)
    expect(get(rows, 'Velocidad máx.').opp).toBe('0 u/s')
  })

  it('sin golpes en la partida, «0» y nunca menos golpes que goles', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }, { host: 6, guest: 0 }))
    start(guest, clock)
    clock.advance(2000)
    const rows = rowsOf(host)
    expect(get(rows, 'Golpes')).toMatchObject({ me: '7', opp: '0' })
    expect(get(rows, 'Velocidad máx.')).toMatchObject({ me: '0 u/s', opp: '0 u/s' })
    expect(rowsOf(guest).find((r) => r.label === 'Goles')).toMatchObject({ me: '0', opp: '7' })
  })

  const ownGoalY = TABLE_H - 0.15 * TABLE_H // y del mazo del anfitrión al empezar

  it('un disco apoyado y empujado por mi mazo cuenta un solo golpe (el gol rival no lo enmascara)', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    // El disco está entre mi mazo y mi portería; mi mazo baja y lo empuja hasta que marca el invitado.
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: ownGoalY + 55, vx: 0, vy: 0 }, { host: 0, guest: 6 }))
    start(guest, clock)
    host.aim = { x: TABLE_W / 2, y: TABLE_H }
    clock.advance(3000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    const rows = rowsOf(host)
    expect(get(rows, 'Golpes').me).toBe('1')
    expect(Number(get(rows, 'Velocidad máx.').me.replace(' u/s', ''))).toBeGreaterThan(100)
  })

  it('un disco que rebota en mi mazo parado no cuenta como golpe mío ni sube mi velocidad', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pointer = false // el mazo no se mueve
    // Entre el mazo y la portería, el disco sube, choca con el mazo parado y vuelve a mi portería.
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: ownGoalY + 80, vx: 0, vy: -900 }, { host: 0, guest: 6 }))
    start(guest, clock)
    clock.advance(3000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    const rows = rowsOf(host)
    expect(get(rows, 'Goles')).toMatchObject({ me: '0', opp: '7' })
    expect(get(rows, 'Golpes').me).toBe('0')
    expect(get(rows, 'Velocidad máx.').me).toBe('0 u/s')
  })

  it('cuenta un golpe del rival cada vez que me cede el disco, con la velocidad que trae', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    start(host, clock, liveWorld({ x: TABLE_W / 2, y: TABLE_H * 0.8, vx: 0, vy: 0 }, { host: 6, guest: 0 }))
    start(guest, clock)
    pair.inject('guest', guestSt(1, { x: 300, y: 200 }, { hseq: 1, own: 'host', p: { x: TABLE_W / 2, y: MID + 5, vx: 0, vy: 600 } }))
    clock.advance(100)
    // Gana el anfitrión (gol visto por el invitado): termina la partida.
    pair.inject('guest', guestSt(2, { x: 300, y: 200 }, { hseq: 1, own: 'host', g: 1 }))
    clock.advance(500)
    expect(host.finish).toHaveBeenCalledTimes(1)
    const rows = rowsOf(host)
    expect(get(rows, 'Goles')).toMatchObject({ me: '7', opp: '0' })
    expect(get(rows, 'Golpes').opp).toBe('1')
    expect(get(rows, 'Velocidad máx.').opp).toBe('600 u/s')
  })
})


describe('startAirHockey: el peloteo viaja con el disco', () => {
  const puck = { x: 250, y: MID - 5, vx: 0, vy: 400 }

  it('el que cede manda rally y el que recibe calcula el mismo nivel', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const world = liveWorld({ x: 250, y: MID + 5, vx: 0, vy: -600 })
    world.rally = 13
    start(host, clock, world)
    start(guest, clock)
    clock.advance(500)
    expect(sts(host).find((m) => m.own === 'guest')!.rally).toBe(13)
    expect(guest.last().world.rally).toBe(13)
    expect(host.last().world.rally).toBe(13)
  })

  it('un traspaso sin rally (versión anterior) deja el contador a 0', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    const world = liveWorld({ x: 250, y: 700, vx: 0, vy: 0 })
    world.rally = 9
    start(host, clock, world)
    pair.inject('guest', guestSt(1, { x: 250, y: 100 }, { hseq: 1, own: 'host', p: puck }))
    clock.advance(TICK * 2 + 1)
    expect(host.last().world.rally).toBe(0)
  })

  it('el traspaso con rally lo recupera, y a ese nivel el disco supera la velocidad base', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', guestSt(1, { x: 250, y: 100 }, { hseq: 1, own: 'host', p: { ...puck, vy: 1500 }, rally: 24 }))
    clock.advance(TICK + 1)
    expect(host.last().world.rally).toBe(24)
    expect(host.last().world.puck.vy).toBeGreaterThan(1300)
  })
})

describe('startAirHockey: un golpe no se cuenta dos veces al cambiar de dueño', () => {
  it('el mazo rival que acompaña al disco tras el traspaso no suma otro golpe', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    // El anfitrión estaba un poco más atrás; golpea, cede el disco y sigue hasta junto a la línea.
    pair.inject('host', hostSt(1, 'e1', { m: { x: 250, y: MID + 64 } }))
    clock.advance(500)
    pair.inject('host', hostSt(2, 'e1', { m: { x: 250, y: MID + MALLET_R }, hseq: 1, own: 'guest', p: { x: 250, y: MID - 8, vx: 0, vy: -100 }, rally: 1 }))
    for (let i = 0; i < 10; i++) {
      clock.advance(TICK)
      expect(guest.last().world.rally).toBe(1)
    }
  })

  it.each([0, 40, 120])('con dos lados de verdad y %i ms de red, el golpe cuenta una vez en los dos', (latency) => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock, latency })
    const y0 = MID + 4
    host.aim = { x: 250, y: y0 + MALLET_R + PUCK_R + 2 }
    guest.aim = { x: 60, y: 60 }
    const world = liveWorld({ x: 250, y: y0, vx: 0, vy: 0 })
    world.mallets.host = { ...host.aim, vx: 0, vy: 0 }
    start(host, clock, world)
    start(guest, clock)
    clock.advance(latency * 2 + 300)
    // Empujón suave y, justo después, el mazo lo acompaña hasta la línea.
    for (let i = 0; i < 2; i++) {
      host.aim = { x: 250, y: host.aim.y - 2 }
      clock.advance(TICK)
    }
    host.aim = { x: 250, y: MID + MALLET_R }
    // El tiempo de que viaje y se simule, sin llegar a la portería (el gol pondría el contador a 0).
    clock.advance(latency * 2 + 150)
    expect(host.last().world.rally).toBe(1)
    expect(guest.last().world.rally).toBe(1)
  })
})
