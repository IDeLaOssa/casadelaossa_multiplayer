import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, InputAction, MatchResult, MatchSession } from '../../../src/core/contracts'
import { MALLET_R, START_PAUSE_MS, TABLE_H, TABLE_W, TICK_HZ } from '../../../src/games/airhockey/config'
import { startAirHockey, type View } from '../../../src/games/airhockey/controller'
import { initialWorld, type Vec, type World } from '../../../src/games/airhockey/physics'
import { createLocalSession } from '../../../src/games/local-session'

const TICK = 1000 / TICK_HZ
const MID = TABLE_H / 2
const GAME: GameModule = { id: 'airhockey', name: 'Air hockey', mode: 'realtime', mount: () => ({ destroy() {} }) }

/** Reloj falso: `advance` dispara los intervalos en orden; `jump` deja pasar el tiempo sin dispararlos (pestaña congelada). */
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
  views: View[]
  finish: ReturnType<typeof vi.fn<(r: MatchResult) => void>>
  /** Si devuelve true, el mensaje se anota en `sent` pero se pierde por el camino. */
  drop?: (d: unknown) => boolean
  last(): View
}

function setup(transport: 'p2p' | 'relay' = 'p2p') {
  const pair = createLocalSession(GAME, { sync: true })
  const wrap = (base: MatchSession): SideSetup => {
    const s = {} as SideSetup
    s.aim = { x: 0, y: 0 }
    s.pointer = true
    s.sent = []
    s.views = []
    s.finish = vi.fn(base.finish)
    s.session = {
      ...base,
      input: { get: (a: InputAction) => (a === 'aimX' ? s.aim.x : a === 'aimY' ? s.aim.y : 0), hasPointer: () => s.pointer, destroy() {} },
      net: {
        ...base.net,
        send: (d: unknown) => {
          s.sent.push(d)
          if (!s.drop?.(d)) base.net.send(d)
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
  const c = startAirHockey(s.session, id, (v) => s.views.push(structuredClone(v)), clock, world ? { world } : undefined)
  if (ready) c.ready()
  return c
}

beforeEach(() => sessionStorage.clear())

/** Claves de sessionStorage del anfitrión (matchId de la sesión local). */
const SCORE_KEY = 'ah-score:local-airhockey'
const LIVE_KEY = 'ah-live:local-airhockey'

const ofType = (msgs: unknown[], t: string) => msgs.filter((m) => (m as { t: string }).t === t) as Record<string, unknown>[]

describe('startAirHockey: anfitrión', () => {
  it.each([
    ['p2p', 3],
    ['relay', 4],
  ] as const)('con transporte %s manda una instantánea cada %i ticks', (transport, every) => {
    const clock = fakeClock()
    const { pair, host } = setup(transport)
    start(host, clock)
    pair.inject('guest', { t: 'hi' })
    clock.advance(TICK * 24 + 1)
    const tick = host.last().world.tick
    expect(tick).toBe(24)
    const snaps = ofType(host.sent, 'snap')
    expect(snaps.map((s) => s.tick)).toEqual(Array.from({ length: 24 / every }, (_, i) => (i + 1) * every))
    expect(host.last().transport).toBe(transport)
    expect(host.last().mySide).toBe('host')
  })

  it('las instantáneas van sin velocidades y con coordenadas a 1 decimal', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.puck.vx = 333.333
    w.puck.vy = -77.777
    start(host, clock, w)
    pair.inject('guest', { t: 'hi' })
    clock.advance(500)
    const snaps = ofType(host.sent, 'snap')
    expect(snaps.length).toBeGreaterThan(5)
    const oneDecimal = (v: number) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9
    for (const s of snaps) {
      const bodies = [s.puck, (s.mallets as Record<string, unknown>).host, (s.mallets as Record<string, unknown>).guest] as Record<string, number>[]
      for (const b of bodies) {
        expect(Object.keys(b).sort()).toEqual(['x', 'y'])
        expect(oneDecimal(b.x) && oneDecimal(b.y)).toBe(true)
      }
    }
  })

  it('descarta una entrada con seq menor o igual al último aplicado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', { t: 'in', x: 100, y: 200, seq: 10 })
    clock.advance(500)
    pair.inject('guest', { t: 'in', x: 400, y: 300, seq: 9 }) // antigua, llega tarde
    pair.inject('guest', { t: 'in', x: 400, y: 300, seq: 10 }) // repetida
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(100)
    pair.inject('guest', { t: 'in', x: 400, y: 300, seq: 11 })
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
  })

  it('un seq muy por debajo del último (más de 1 000 000) es un reinicio del invitado y se acepta', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', { t: 'in', x: 100, y: 200, seq: 5_000_000 })
    clock.advance(500)
    pair.inject('guest', { t: 'in', x: 400, y: 300, seq: 10 })
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
    pair.inject('guest', { t: 'in', x: 100, y: 300, seq: 9 })
    clock.advance(500)
    expect(host.last().world.mallets.guest.x).toBeCloseTo(400)
  })

  it('el invitado numera sus entradas con un seq creciente', () => {
    const clock = fakeClock()
    const { guest } = setup()
    start(guest, clock)
    clock.advance(500)
    const seqs = ofType(guest.sent, 'in').map((m) => m.seq as number)
    expect(seqs.length).toBeGreaterThan(5)
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
  })

  it('el objetivo que manda el invitado mueve su mazo en el mundo del anfitrión', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    guest.aim = { x: 100, y: 200 }
    start(host, clock)
    start(guest, clock)
    clock.advance(1000)
    const m = host.last().world.mallets.guest
    expect(m.x).toBeCloseTo(100)
    expect(m.y).toBeCloseTo(200)
  })

  it('el mazo del invitado nunca entra en la mitad del anfitrión, aunque mande y = TABLE_H', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    guest.aim = { x: TABLE_W / 2, y: TABLE_H }
    start(host, clock)
    start(guest, clock)
    clock.advance(500)
    // El invitado ya recorta antes de enviar…
    const ins = ofType(guest.sent, 'in')
    expect(ins.length).toBeGreaterThan(0)
    for (const m of ins) expect(m.y as number).toBeLessThanOrEqual(MID - MALLET_R)
    // …y el anfitrión vuelve a recortar lo que llega, aunque sea un mensaje manipulado.
    pair.inject('guest', { t: 'in', x: TABLE_W / 2, y: TABLE_H, seq: 1e12 })
    for (let i = 0; i < 60; i++) {
      clock.advance(TICK)
      expect(host.last().world.mallets.guest.y).toBeLessThanOrEqual(MID - MALLET_R + 1e-9)
    }
  })

  it('suaviza las entradas del invitado a 30 Hz: el mazo avanza lo mismo en cada tick', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', { t: 'hi' })
    clock.advance(5) // desfase entre el tick y las entradas
    let x = 60
    let seq = 0
    pair.inject('guest', { t: 'in', x, y: 200, seq: ++seq })
    clock.every(1000 / 30, () => pair.inject('guest', { t: 'in', x, y: 200, seq: ++seq }))
    clock.advance(500) // el mazo llega a x = 60
    expect(host.last().world.mallets.guest.x).toBeCloseTo(60)
    clock.every(1000 / 30, () => (x += 20)) // 600 u/s: 10 u por tick
    clock.advance(200)
    const from = host.views.length
    clock.advance(500)
    const xs = host.views.slice(from - 1).map((v) => v.world.mallets.guest.x)
    const deltas = xs.slice(1).map((v, i) => v - xs[i])
    expect(deltas.length).toBeGreaterThan(25)
    for (const d of deltas) {
      expect(d).toBeGreaterThan(6)
      expect(d).toBeLessThan(14)
    }
  })

  it('si el bucle se retrasa, da como mucho 5 pasos fijos y descarta el resto', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    pair.inject('guest', { t: 'hi' })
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
    pair.inject('guest', { t: 'hi' })
    clock.advance(2900)
    expect(host.last().waiting).toBe(false)
    clock.advance(200)
    expect(host.last().waiting).toBe(true)
    const frozen = host.last().world.tick
    clock.advance(1000)
    expect(host.last().waiting).toBe(true)
    expect(host.last().world.tick).toBe(frozen)
    pair.inject('guest', { t: 'hi' })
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
    pair.inject('host', { t: 'hi' })
    clock.advance(TICK)
    expect(guest.last().waiting).toBe(false)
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
    expect(ofType(host.sent, 'snap')).toHaveLength(0)
    pair.inject('guest', { t: 'hi' })
    clock.advance(TICK + 1)
    expect(host.last().waiting).toBe(false)
    expect(host.last().world.tick).toBe(1)
  })

  it('ningún lado manda "hi" ni entradas antes de ready()', () => {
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

describe('startAirHockey: invitado', () => {
  it('dibuja su mazo en el objetivo local aunque no haya llegado ninguna instantánea', () => {
    const clock = fakeClock()
    const { guest } = setup()
    guest.aim = { x: 120, y: 150 }
    start(guest, clock)
    clock.advance(TICK)
    const v = guest.last()
    expect(v.mySide).toBe('guest')
    expect(v.world.mallets.guest).toMatchObject({ x: 120, y: 150 })
    guest.aim = { x: 300, y: 100 }
    clock.advance(TICK)
    expect(guest.last().world.mallets.guest).toMatchObject({ x: 300, y: 100 })
  })

  it.each([
    ['p2p', 30],
    ['relay', 15],
  ] as const)('con transporte %s manda unas %i entradas por segundo', (transport, perSecond) => {
    const clock = fakeClock()
    const { guest } = setup(transport)
    start(guest, clock)
    clock.advance(1000 + 1)
    expect(ofType(guest.sent, 'in').length).toBe(perSecond)
  })

  it('dibuja el disco interpolado a partir de las instantáneas del anfitrión', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.puck.vx = 300
    start(host, clock, w)
    start(guest, clock)
    clock.advance(1000)
    const hostAt = (ms: number) => host.views.find((v) => Math.abs(v.world.tick * TICK - ms) < TICK / 2)!.world.puck.x
    const gx = guest.last().world.puck.x
    // El invitado va con unos 100 ms de retraso respecto al anfitrión.
    expect(gx).toBeGreaterThan(hostAt(1000 - 200))
    expect(gx).toBeLessThan(hostAt(1000 - 50))
  })
})

describe('startAirHockey: fin de partida', () => {
  it('con 6-0 y un gol del anfitrión, los dos llaman a finish una vez con el mismo marcador', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.score = { host: 6, guest: 0 }
    w.puck = { x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }
    w.mallets.guest = { x: MALLET_R, y: MALLET_R, vx: 0, vy: 0 }
    guest.aim = { x: 0, y: 0 }
    start(host, clock, w)
    start(guest, clock)
    clock.advance(2000)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(host.finish).toHaveBeenCalledWith({ winner: 'me', score: '7-0' })
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '7-0' })
    expect(host.last().world.over).toBe('host')
    expect(guest.last().world.over).toBe('host')
    // El anfitrión mandó varias instantáneas finales con over.
    expect(ofType(host.sent, 'snap').filter((s) => s.over === 'host').length).toBeGreaterThan(1)
  })
})

describe('startAirHockey: reenvío del final', () => {
  const overWorld = () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.score = { host: 6, guest: 2 }
    w.puck = { x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }
    w.mallets.guest = { x: MALLET_R, y: MALLET_R, vx: 0, vy: 0 }
    return w
  }
  const overSnaps = (s: SideSetup) => ofType(s.sent, 'snap').filter((m) => m.over !== null).length

  it('aunque se pierdan las primeras instantáneas con over, el invitado acaba llamando a finish una vez', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    let dropped = 0
    host.drop = (d) => {
      const m = d as { t: string; over?: unknown }
      if (m.t === 'snap' && m.over && dropped < 30) {
        dropped++
        return true
      }
      return false
    }
    guest.aim = { x: 0, y: 0 }
    start(host, clock, overWorld())
    start(guest, clock)
    clock.advance(5000)
    expect(dropped).toBe(30)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '7-2' })
    expect(host.finish).toHaveBeenCalledTimes(1)
  })

  it('tras over reenvía la instantánea final con cada "hi" hasta stop()', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    const h = start(host, clock, overWorld())
    pair.inject('guest', { t: 'hi' })
    clock.advance(500)
    const n0 = overSnaps(host)
    clock.advance(3000)
    expect(overSnaps(host) - n0).toBe(3)
    h.stop()
    clock.advance(3000)
    expect(overSnaps(host) - n0).toBe(3)
  })

  it('tras over responde con la instantánea final a un "in" o un "hi" del invitado', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock, overWorld())
    pair.inject('guest', { t: 'hi' })
    clock.advance(500)
    const n0 = overSnaps(host)
    pair.inject('guest', { t: 'hi' })
    expect(overSnaps(host)).toBe(n0 + 1)
    pair.inject('guest', { t: 'in', x: 100, y: 100, seq: 1 })
    expect(overSnaps(host)).toBe(n0 + 2)
  })
})

describe('startAirHockey: el invitado termina al mostrar el final', () => {
  const snapAt = (tick: number, over: 'host' | 'guest' | null) => {
    const w = initialWorld()
    w.tick = tick
    w.score = over ? { host: 7, guest: 3 } : { host: 6, guest: 3 }
    w.over = over
    return { t: 'snap', epoch: 'e1', ...w }
  }

  it('llama a finish cuando la instantánea con over se dibuja, tras el retardo de interpolación', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    clock.advance(TICK)
    pair.inject('host', snapAt(1, null))
    clock.advance(TICK)
    pair.inject('host', snapAt(2, 'host'))
    expect(guest.finish).not.toHaveBeenCalled()
    clock.advance(TICK * 3)
    expect(guest.finish).not.toHaveBeenCalled()
    expect(guest.last().world.over).toBeNull()
    clock.advance(150)
    expect(guest.last().world.over).toBe('host')
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '7-3' })
  })

  it('si a los 1000 ms aún no se ha mostrado el over, llama a finish igualmente', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    pair.inject('host', snapAt(10, null))
    // Llega con un tick antiguo: el buffer la descarta y nunca se dibuja.
    pair.inject('host', snapAt(5, 'guest'))
    clock.advance(900)
    expect(guest.finish).not.toHaveBeenCalled()
    clock.advance(200)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'me', score: '7-3' })
    clock.advance(2000)
    expect(guest.finish).toHaveBeenCalledTimes(1)
  })
})

describe('startAirHockey: recarga del anfitrión', () => {
  const midGame = () => {
    const w = initialWorld()
    w.pauseMs = 0
    w.tick = 5000
    w.score = { host: 2, guest: 1 }
    return w
  }

  it('el invitado sigue viendo instantáneas del anfitrión recargado y se conserva el marcador', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h1 = start(host, clock, midGame())
    start(guest, clock)
    clock.advance(1000)
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    const epochs1 = new Set(ofType(host.sent, 'snap').map((s) => s.epoch))
    expect(epochs1.size).toBe(1)
    // Recarga: el controlador viejo se para y arranca uno nuevo desde initialWorld().
    h1.stop()
    host.sent.length = 0
    start(host, clock)
    clock.advance(2000)
    const epochs2 = new Set(ofType(host.sent, 'snap').map((s) => s.epoch))
    expect(epochs2.size).toBe(1)
    expect([...epochs2][0]).not.toBe([...epochs1][0])
    expect(ofType(guest.sent, 'resume')[0]).toMatchObject({ score: { host: 2, guest: 1 } })
    expect(host.last().world.score).toEqual({ host: 2, guest: 1 })
    // El invitado no se ha quedado congelado: su mundo sigue las instantáneas nuevas.
    const t1 = guest.last().world.tick
    expect(guest.last().world.score).toEqual({ host: 2, guest: 1 })
    clock.advance(500)
    expect(guest.last().world.tick).toBeGreaterThan(t1)
    expect(guest.last().world.tick).toBeLessThan(5000)
  })

  it('al adoptar el marcador coloca el disco en el centro con la pausa de salida', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.puck = { x: 100, y: 600, vx: 0, vy: 0 }
    start(host, clock, w)
    pair.inject('guest', { t: 'hi' })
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
    pair.inject('guest', { t: 'hi' })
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
    pair.inject('guest', { t: 'hi' })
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
    pair.inject('guest', { t: 'hi' })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 3, guest: 2 })
    pair.inject('guest', { t: 'resume', score: { host: 0, guest: 6 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 3, guest: 2 })
  })

  it('guarda el marcador en cada gol y borra las dos claves al terminar', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.score = { host: 5, guest: 2 }
    w.puck = { x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }
    w.mallets.guest = { x: MALLET_R, y: MALLET_R, vx: 0, vy: 0 }
    start(host, clock, w)
    pair.inject('guest', { t: 'hi' })
    clock.advance(500)
    expect(JSON.parse(sessionStorage.getItem(SCORE_KEY)!)).toEqual({ host: 6, guest: 2 })
    const w2 = initialWorld()
    w2.pauseMs = 0
    w2.score = { host: 6, guest: 2 }
    w2.puck = { x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }
    w2.mallets.guest = { x: MALLET_R, y: MALLET_R, vx: 0, vy: 0 }
    sessionStorage.removeItem(SCORE_KEY)
    const { pair: p2, host: h2 } = setup()
    start(h2, clock, w2)
    p2.inject('guest', { t: 'hi' })
    clock.advance(500)
    expect(h2.last().world.over).toBe('host')
    expect(sessionStorage.getItem(SCORE_KEY)).toBeNull()
    expect(sessionStorage.getItem(LIVE_KEY)).toBeNull()
  })

  it('ignora un resume si ya ha habido goles desde que arrancó', () => {
    sessionStorage.setItem(LIVE_KEY, '1')
    const clock = fakeClock()
    const { pair, host } = setup()
    const w = initialWorld()
    w.pauseMs = 0
    w.puck = { x: TABLE_W / 2, y: 40, vx: 0, vy: -1200 }
    w.mallets.guest = { x: MALLET_R, y: MALLET_R, vx: 0, vy: 0 }
    start(host, clock, w)
    pair.inject('guest', { t: 'hi' })
    clock.advance(500)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
    pair.inject('guest', { t: 'resume', score: { host: 3, guest: 3 } })
    clock.advance(100)
    expect(host.last().world.score).toEqual({ host: 1, guest: 0 })
  })

  it('una instantánea tardía del epoch anterior no vuelve a cambiar de epoch', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    start(guest, clock)
    const snapOf = (epoch: string, tick: number, host: number) => {
      const w = initialWorld()
      w.tick = tick
      w.score = { host, guest: 0 }
      return { t: 'snap', epoch, ...w }
    }
    pair.inject('host', snapOf('viejo', 900, 3))
    clock.advance(200)
    pair.inject('host', snapOf('nuevo', 1, 0))
    expect(ofType(guest.sent, 'resume')).toHaveLength(1)
    pair.inject('host', snapOf('viejo', 901, 3))
    pair.inject('host', snapOf('nuevo', 2, 0))
    clock.advance(300)
    expect(ofType(guest.sent, 'resume')).toHaveLength(1)
    expect(guest.last().world.tick).toBe(2)
  })
})

describe('startAirHockey: pestaña oculta', () => {
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  afterEach(() => setHidden(false))

  it('el invitado oculto deja de mandar "hi" y entradas, y el anfitrión pasa a esperar', () => {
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
    expect(ofType(guest.sent.slice(n), 'in').length).toBeGreaterThan(0)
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
    const over = { t: 'snap', epoch: 'e1', ...initialWorld(), tick: 9999, over: 'host' }
    pair.inject('host', over)
    pair.inject('guest', { t: 'in', x: 1, y: 1, seq: 1 })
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
