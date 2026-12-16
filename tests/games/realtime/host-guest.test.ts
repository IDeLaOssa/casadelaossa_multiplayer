import { beforeEach, describe, expect, it } from 'vitest'
import type { GameModule, MatchSession } from '../../../src/core/contracts'
import { createLocalSession } from '../../../src/games/local-session'
import { startHostGuest, type HGView, type HostGuestGame, type Side } from '../../../src/games/realtime/host-guest'

const TICK = 1000 / 60
const GAME: GameModule = { id: 'futsal', name: 'Juguete', mode: 'realtime', mount: () => ({ destroy() {} }) }

/** Reloj falso: `advance` dispara los intervalos en orden. */
function fakeClock() {
  let t = 0
  let ids = 0
  const timers = new Map<number, { ms: number; fn: () => void; due: number }>()
  return {
    now: () => t,
    every(ms: number, fn: () => void) {
      const id = ++ids
      timers.set(id, { ms, fn, due: t + ms })
      return () => void timers.delete(id)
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
  }
}

/** Juego de juguete: el invitado suma `v` a `n` en cada paso; al llegar a 10 es gol del anfitrión y `n` vuelve a 0. */
type W = { tick: number; n: number; score: Record<Side, number>; over: Side | null }
type I = { v: number }
type R = { host: number; guest: number }

const toyWorld = (): W => ({ tick: 0, n: 0, score: { host: 0, guest: 0 }, over: null })
const goalsOk = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 3

function toyGame(input: () => I): HostGuestGame<W, I, R> {
  let last: I = { v: 0 }
  return {
    key: 'toy',
    initialWorld: toyWorld,
    step(w, _local, remote) {
      const n = w.n + remote.v
      if (n < 10) return { world: { ...w, tick: w.tick + 1, n }, goal: false }
      const score = { ...w.score, host: w.score.host + 1 }
      return { world: { ...w, tick: w.tick + 1, n: 0, score, over: score.host >= 3 ? 'host' : null }, goal: true }
    },
    over: (w) => w.over,
    tick: (w) => w.tick,
    score: (w) => w.score,
    readInput: () => input(),
    hostReceive(incoming) {
      last = incoming
    },
    hostRemote: () => last,
    inputWire: (i) => ({ v: i.v }),
    parseInput: (x) => (typeof x.v === 'number' && Number.isFinite(x.v) ? { v: x.v } : null),
    snapWire: (w) => ({ tick: w.tick, n: w.n, score: { ...w.score }, over: w.over }),
    parseSnap(x) {
      const s = x.score as R | undefined
      if (!Number.isInteger(x.tick) || typeof x.n !== 'number' || !s || !Number.isInteger(s.host) || !Number.isInteger(s.guest)) return null
      const over = x.over === 'host' || x.over === 'guest' ? x.over : null
      return { tick: x.tick as number, n: x.n, score: { host: s.host, guest: s.guest }, over }
    },
    interpolate: (a, b, f) => ({ ...a, n: a.n + (b.n - a.n) * f }),
    guestView: (sampled) => sampled ?? toyWorld(),
    saveState: (w) => ({ ...w.score }),
    parseState(x) {
      const o = x as R | null
      return o && typeof o === 'object' && goalsOk(o.host) && goalsOk(o.guest) ? { host: o.host, guest: o.guest } : null
    },
    restoreState: (w, r) => ({ ...w, n: 0, score: { ...r } }),
  }
}

function side(base: MatchSession, v: number) {
  const views: HGView<W>[] = []
  const sent: Record<string, unknown>[] = []
  const session: MatchSession = {
    ...base,
    net: {
      ...base.net,
      send: (d: unknown) => {
        sent.push(d as Record<string, unknown>)
        base.net.send(d)
      },
      transport: () => 'p2p',
    },
  }
  const start = (clock: ReturnType<typeof fakeClock>, world?: W) => {
    const c = startHostGuest(session, toyGame(() => ({ v })), (view) => views.push(structuredClone(view)), clock, world ? { world } : undefined)
    c.ready()
    return c
  }
  return { views, sent, start, last: () => views[views.length - 1] }
}

beforeEach(() => sessionStorage.clear())

describe('startHostGuest', () => {
  it('el anfitrión aplica la entrada del invitado y el invitado ve el mundo', () => {
    const clock = fakeClock()
    const pair = createLocalSession(GAME, { sync: true })
    const host = side(pair.host, 0)
    const guest = side(pair.guest, 0.25)
    host.start(clock)
    guest.start(clock)
    clock.advance(1000)
    const ins = guest.sent.filter((m) => m.t === 'in')
    expect(ins.length).toBe(30)
    expect(ins[0]).toMatchObject({ v: 0.25 })
    expect(host.last().waiting).toBe(false)
    expect(host.last().mySide).toBe('host')
    // 0,25 por paso: cada 40 pasos, un gol del anfitrión.
    expect(host.last().world.score.host).toBeGreaterThan(0)
    expect(guest.last().mySide).toBe('guest')
    expect(guest.last().world.tick).toBeGreaterThan(30)
    expect(guest.last().world.score.host).toBeGreaterThan(0)
    expect(JSON.parse(sessionStorage.getItem('toy-score:local-futsal')!)).toEqual(host.last().world.score)
    expect(sessionStorage.getItem('toy-live:local-futsal')).toBe('1')
  })

  it('el estado guardado sobrevive a una recarga del anfitrión vía resume', () => {
    const clock = fakeClock()
    const pair = createLocalSession(GAME, { sync: true })
    const host = side(pair.host, 0)
    const guest = side(pair.guest, 0)
    const h1 = host.start(clock, { ...toyWorld(), tick: 500, score: { host: 2, guest: 1 } })
    guest.start(clock)
    clock.advance(1000)
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    // Recarga sin marcador guardado (no hubo goles en este arranque): lo recupera del invitado.
    h1.stop()
    host.start(clock)
    clock.advance(2000)
    expect(guest.sent.filter((m) => m.t === 'resume')[0]).toEqual({ t: 'resume', state: { host: 2, guest: 1 } })
    expect(host.last().world.score).toEqual({ host: 2, guest: 1 })
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    expect(guest.last().world.tick).toBeLessThan(500)
  })

  it('parseInput null descarta el mensaje', () => {
    const clock = fakeClock()
    const pair = createLocalSession(GAME, { sync: true })
    const host = side(pair.host, 0)
    host.start(clock)
    pair.inject('guest', { t: 'in', seq: 1, v: 'mucho' })
    clock.advance(500)
    // Ni cuenta como señal de vida ni mueve el mundo.
    expect(host.last().waiting).toBe(true)
    expect(host.last().world.tick).toBe(0)
    pair.inject('guest', { t: 'in', seq: 2, v: 10 })
    clock.advance(TICK * 2 + 1)
    expect(host.last().waiting).toBe(false)
    expect(host.last().world.score.host).toBeGreaterThan(0)
  })
})
