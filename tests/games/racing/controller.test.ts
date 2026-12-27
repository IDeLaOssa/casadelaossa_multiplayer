import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule, InputAction, InputSource, MatchResult, MatchSession } from '../../../src/core/contracts'
import { COUNTDOWN_MS, FINISH_GRACE_MS, SILENCE_MS, TICK_HZ } from '../../../src/games/racing/config'
import { createInputReader, startRacing, type RcView } from '../../../src/games/racing/controller'
import { newCar } from '../../../src/games/racing/car'
import { stWire } from '../../../src/games/racing/protocol'
import { formatRaceTime } from '../../../src/games/racing/race'
import { pointAt, project } from '../../../src/games/racing/track'
import { TRACKS } from '../../../src/games/racing/tracks'
import { createLocalSession } from '../../../src/games/local-session'

const TICK = 1000 / TICK_HZ
const GAME: GameModule = { id: 'racing', name: 'Carreras', mode: 'realtime', mount: () => ({ destroy() {} }) }
const MATCH = 'local-racing'
const TRACK = TRACKS.indianapolis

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
    /** Avanza hasta que se cumpla `cond` (o `max` ms). */
    until(cond: () => boolean, max = 120_000) {
      const end = t + max
      do this.advance(TICK)
      while (!cond() && t < end)
    },
    /** Pasa el tiempo sin que salte ningún temporizador (pestaña congelada): luego siguen desde ahí. */
    freeze(ms: number) {
      t += ms
      for (const tm of timers.values()) tm.due += ms
    },
    pending: () => timers.size,
  }
}
type Clock = ReturnType<typeof fakeClock>

type SideSetup = {
  session: MatchSession
  keys: Partial<Record<InputAction, number>>
  sent: unknown[]
  views: RcView[]
  times: number[]
  finish: ReturnType<typeof vi.fn<(r: MatchResult) => void>>
  drop?: (d: unknown) => boolean
  /** Piloto automático: sigue la línea central. `waitMs`: no acelera hasta esos ms de carrera. */
  pilot?: { waitMs: number }
  last(): RcView
}

/** Par de lados sobre una sesión local síncrona; con `latency`, cada mensaje llega `latency` ms después. */
function setup(transport: 'p2p' | 'relay' = 'p2p', net: { clock?: Clock; latency?: number } = {}) {
  const pair = createLocalSession(GAME, { sync: true, hostName: 'Ana', guestName: 'Beto' })
  const wrap = (base: MatchSession): SideSetup => {
    const s = {} as SideSetup
    s.keys = {}
    s.sent = []
    s.views = []
    s.times = []
    s.finish = vi.fn<(r: MatchResult) => void>()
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
    s.last = () => s.views[s.views.length - 1]!
    return s
  }
  return { pair, host: wrap(pair.host), guest: wrap(pair.guest) }
}

/** Teclas del piloto automático para la vista `v` (apunta a la línea central 160 u por delante). */
function pilotKeys(s: SideSetup, v: RcView) {
  if (!s.pilot) return
  const c = v.me.car
  if (v.raceMs < s.pilot.waitMs) {
    s.keys = {}
    return
  }
  const { s: at } = project(TRACK, c, v.me.progress.i)
  const tg = pointAt(TRACK, (at + 160) % TRACK.length)
  let d = Math.atan2(tg.y - c.y, tg.x - c.x) - c.angle
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  const fast = Math.hypot(c.vx, c.vy) > 250
  s.keys = { moveX: Math.max(-1, Math.min(1, d * 3)), moveY: Math.abs(d) > 0.5 && fast ? 1 : -1 }
}

function start(s: SideSetup, clock: Clock, { ready = true, laps = 1 } = {}) {
  const c = startRacing(
    s.session,
    'indianapolis',
    (v) => {
      // El circuito es grande y no cambia: no se copia.
      const { track, ...rest } = v
      s.views.push({ ...structuredClone(rest), track })
      s.times.push(clock.now())
      pilotKeys(s, v)
    },
    clock,
    { laps },
  )
  if (ready) c.ready()
  return c
}

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.restoreAllMocks())

type Msg = Record<string, any>
const ofType = (msgs: unknown[], t: string) => msgs.filter((m) => (m as { t: string }).t === t) as Msg[]
const moved = (v: RcView, from: { x: number; y: number }) => Math.hypot(v.me.car.x - from.x, v.me.car.y - from.y) > 1e-6
const finishedOf = (s: SideSetup) => s.views.find((v) => v.phase === 'finished' || v.phase === 'over')
const scoreRe = /^\d+:\d\d\.\d-(\d+:\d\d\.\d|DNF)$/

describe('createInputReader', () => {
  const src = (keys: Partial<Record<InputAction, number>>): InputSource => ({ get: (a) => keys[a] ?? 0, destroy() {} })

  it('W/↑ (moveY −1) acelera, S/↓ frena, moveX gira y action1 es el freno de mano', () => {
    const keys: Partial<Record<InputAction, number>> = { moveY: -1, moveX: 0.5 }
    const read = createInputReader(src(keys))
    expect(read()).toEqual({ throttle: 1, steer: 0.5, handbrake: false })
    keys.moveY = 1
    keys.action1 = 1
    expect(read()).toEqual({ throttle: -1, steer: 0.5, handbrake: true })
  })

  it('sin entrada todo es 0 (no −0)', () => {
    const r = createInputReader(src({ moveX: -0, moveY: -0 }))()
    expect(Object.is(r.throttle, 0) && Object.is(r.steer, 0)).toBe(true)
  })

  it('con el pad táctil en uso acelera solo mientras no frena', () => {
    const keys: Partial<Record<InputAction, number>> = {}
    let touch = true
    const read = createInputReader(src(keys), () => touch)
    expect(read().throttle).toBe(1)
    keys.moveY = 1
    expect(read().throttle).toBe(-1)
    keys.moveY = 0
    touch = false
    expect(read().throttle).toBe(0)
  })
})

describe('startRacing: arranque', () => {
  it('ningún lado manda nada antes de ready(), y se espera hasta oír al rival', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    const h = start(host, clock, { ready: false })
    start(guest, clock, { ready: false })
    clock.advance(1000)
    expect(host.sent).toHaveLength(0)
    expect(host.last().phase).toBe('waiting')
    expect(host.last()).toMatchObject({ me: { name: 'Ana', side: 'host' }, rivals: [{ name: 'Beto', side: 'guest' }], laps: 1 })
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
    pair.inject('guest', { t: 'hi', ts: 0 })
    clock.advance(TICK * 24 + 1)
    expect(ofType(host.sent, 'st')).toHaveLength(24 / every)
    expect(host.last()).toMatchObject({ transport })
  })

  it('con 150 ms por relé nadie se mueve antes del ¡Ya! y los dos arrancan con ≤ 20 ms de diferencia (latencias simétricas)', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    // Los dos pisan el acelerador desde el principio.
    host.keys = { moveY: -1 }
    guest.keys = { moveY: -1 }
    start(host, clock)
    start(guest, clock)
    clock.advance(COUNTDOWN_MS + 2000)
    const grid = { host: host.views[0]!.me.car, guest: guest.views[0]!.me.car }
    const firstMove = (s: SideSetup, from: { x: number; y: number }) => s.times[s.views.findIndex((v) => moved(v, from))]!
    const hMove = firstMove(host, grid.host)
    const gMove = firstMove(guest, grid.guest)
    // Hubo cuenta atrás en los dos, y en ella nadie se mueve.
    for (const s of [host, guest]) {
      const cd = s.views.filter((v) => v.phase === 'countdown')
      expect(cd.length).toBeGreaterThan(60)
      expect(Math.max(...cd.map((v) => v.countdownMs))).toBeGreaterThan(COUNTDOWN_MS - 600)
    }
    for (const v of host.views.filter((v) => v.phase !== 'racing')) expect(moved(v, grid.host)).toBe(false)
    for (const v of guest.views.filter((v) => v.phase !== 'racing')) expect(moved(v, grid.guest)).toBe(false)
    // El ¡Ya! del anfitrión: su primera vista en carrera.
    const hGo = host.times[host.views.findIndex((v) => v.phase === 'racing')]!
    expect(hMove).toBeGreaterThanOrEqual(hGo)
    expect(gMove).toBeGreaterThanOrEqual(hGo - 20)
    expect(Math.abs(hMove - gMove)).toBeLessThanOrEqual(20)
    // Cada uno cuenta su tiempo desde su salida: los dos relojes de carrera casi iguales.
    expect(Math.abs(host.last().raceMs - guest.last().raceMs)).toBeLessThanOrEqual(20)
  })
})

describe('startRacing: rival en silencio', () => {
  it('si el rival deja de mandar a mitad de carrera, rivalSilent pasa a true tras SILENCE_MS, mi coche sigue y vuelve a false al oírle', () => {
    const clock = fakeClock()
    const { host, guest } = setup('p2p', { clock })
    start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().phase === 'racing')
    clock.advance(1500)
    expect(host.last().rivalSilent).toBe(false)
    guest.drop = () => true // Beto cierra la pestaña: no llega nada más
    host.keys = { moveY: -1 }
    const x0 = host.last().me.car.x
    const y0 = host.last().me.car.y
    clock.advance(SILENCE_MS - 1200)
    expect(host.last().rivalSilent).toBe(false)
    clock.advance(1500 + 2000)
    const v = host.last()
    expect(v.rivalSilent).toBe(true)
    expect(v.phase).toBe('racing')
    expect(Math.hypot(v.me.car.x - x0, v.me.car.y - y0)).toBeGreaterThan(50)
    guest.drop = undefined
    clock.advance(1200)
    expect(host.last().rivalSilent).toBe(false)
  })

  it('en la cuenta atrás y sin carrera en marcha no hay aviso de silencio', () => {
    const clock = fakeClock()
    const { host } = setup('p2p', { clock })
    start(host, clock)
    clock.advance(500)
    expect(host.last().rivalSilent).toBe(false)
  })
})

describe('startRacing: llegada', () => {
  it('el invitado gana por 1 s con 150 ms de lag: los dos reciben finish con el mismo ganador y score con los dos tiempos', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 1000 }
    guest.pilot = { waitMs: 0 }
    start(host, clock)
    start(guest, clock)
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    const hr = host.finish.mock.calls[0]![0]
    const gr = guest.finish.mock.calls[0]![0]
    expect(hr.winner).toBe('opponent')
    expect(gr.winner).toBe('me')
    expect(hr.score).toBe(gr.score)
    expect(hr.score).toMatch(scoreRe)
    // Las estadísticas van desde mi perspectiva: tiempo de cada uno, mejor vuelta y una fila por vuelta mía.
    const { host: tHost, guest: tGuest } = host.last().finishTimes as { host: number; guest: number }
    for (const [r, mine, theirs] of [[hr, tHost, tGuest], [gr, tGuest, tHost]] as const) {
      const rows = r.stats!.rows
      expect(rows[0]).toEqual({ label: 'Tiempo', me: formatRaceTime(mine), opp: formatRaceTime(theirs) })
      expect(rows[1]!.label).toBe('Mejor vuelta')
      expect(rows[1]!.opp).toBe('—')
      // Una fila por vuelta completada (la carrera de prueba es de una vuelta).
      expect(rows.slice(2).map((x) => x.label)).toEqual(['Vuelta 1'])
      expect(rows[2]!.me).toBe(rows[1]!.me)
      expect(rows.every((x, i) => i === 0 || x.opp === '—')).toBe(true)
    }
    const times = host.last().result && host.last().finishTimes
    expect(times).toEqual(guest.last().finishTimes)
    const { host: th, guest: tg } = times as { host: number; guest: number }
    expect(hr.score).toBe(`${formatRaceTime(th)}-${formatRaceTime(tg)}`)
    expect(th - tg).toBeGreaterThan(700)
    expect(th - tg).toBeLessThan(1300)
    expect(host.last()).toMatchObject({ phase: 'over', result: { winner: 'guest', done: true } })
    expect(guest.last()).toMatchObject({ phase: 'over', result: { winner: 'guest', done: true } })
  })

  it('durante la carrera la vista da posición y diferencia con signo', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pilot = { waitMs: 1000 }
    guest.pilot = { waitMs: 0 }
    start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().raceMs > 6000)
    const h = host.last()
    const g = guest.last()
    expect(h.order).toEqual(['guest', 'host'])
    expect(g.order).toEqual(['guest', 'host'])
    // El anfitrión va detrás (positivo) y el invitado delante (negativo), ≈ 1 s.
    expect(h.gapMs!).toBeGreaterThan(600)
    expect(h.gapMs!).toBeLessThan(1400)
    expect(g.gapMs!).toBeLessThan(-600)
    expect(g.gapMs!).toBeGreaterThan(-1400)
    // El rival se ve donde está (interpolado unos ms por detrás).
    const hr = h.rivals[0]!.car
    expect(Math.hypot(hr.x - g.me.car.x, hr.y - g.me.car.y)).toBeLessThan(80)
  })

  it.each([
    ['recarga antes de que llegue su fin', 'reload'],
    ['con el fin perdido 3 veces', 'lose3'],
  ] as const)('el invitado termina primero (%s): el anfitrión recibe su tiempo y el resultado no cambia', (_n, mode) => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 1000 }
    guest.pilot = { waitMs: 0 }
    let lost = 0
    guest.drop = (d) => (d as Msg).t === 'fin' && (mode === 'reload' || lost++ < 3)
    start(host, clock)
    const g1 = start(guest, clock)
    clock.until(() => guest.last().phase === 'finished')
    const myTime = guest.last().finishTimes.guest!
    expect(myTime).toBeGreaterThan(5000)
    if (mode === 'reload') {
      clock.advance(100)
      g1.stop()
      guest.drop = undefined
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
      guest.views.length = 0
      guest.times.length = 0
      start(guest, clock)
      clock.advance(TICK)
      // Vuelve donde estaba: ya ha terminado, con su tiempo.
      expect(guest.last()).toMatchObject({ phase: 'finished', finishTimes: { guest: myTime } })
    }
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    if (mode === 'lose3') expect(lost).toBeGreaterThan(3)
    expect(host.finish).toHaveBeenCalledTimes(1)
    expect(guest.finish).toHaveBeenCalledTimes(1)
    const hr = host.finish.mock.calls[0]![0]
    const gr = guest.finish.mock.calls[0]![0]
    expect(hr.winner).toBe('opponent')
    expect(gr.winner).toBe('me')
    expect(hr.score).toBe(gr.score)
    expect(host.last().finishTimes.guest).toBe(myTime)
    expect(hr.score!.split('-')[1]).toBe(formatRaceTime(myTime))
    expect(sessionStorage.getItem(`rc-fin:${MATCH}`)).toBeNull()
  })

  it("el segundo no termina: a los 30 s del primero, finish con winner del primero y score 'm:ss.d-DNF'", () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().phase === 'finished')
    const t = host.last().finishTimes.host!
    const at = clock.now()
    // Durante la gracia el que terminó sigue en «finished».
    clock.advance(FINISH_GRACE_MS - 2000)
    expect(host.finish).not.toHaveBeenCalled()
    expect(host.last().phase).toBe('finished')
    clock.until(() => guest.finish.mock.calls.length > 0)
    expect(clock.now() - at).toBeLessThan(FINISH_GRACE_MS + 1000)
    const score = `${formatRaceTime(t)}-DNF`
    expect(host.finish).toHaveBeenCalledWith({ winner: 'me', score, stats: expect.anything() })
    // El rival no terminó: «DNF», igual que en su pantalla.
    expect(host.finish.mock.calls[0]![0].stats!.rows[0]!.opp).toBe('DNF')
    expect(guest.finish.mock.calls[0]![0].stats!.rows[0]!.me).toBe('DNF')
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'opponent', score, stats: expect.anything() })
    expect(guest.last().finishTimes).toEqual({ host: t, guest: null })
  })

  it('tiempos iguales al ms → draw', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    host.pilot = { waitMs: 0 }
    start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().phase === 'finished')
    const t = host.last().finishTimes.host!
    // El invitado (inyectado) avisa de exactamente el mismo tiempo.
    pair.inject('guest', { t: 'fin', ms: t })
    clock.advance(200)
    const score = `${formatRaceTime(t)}-${formatRaceTime(t)}`
    expect(host.finish).toHaveBeenCalledWith({ winner: 'draw', score, stats: expect.anything() })
    expect(guest.finish).toHaveBeenCalledWith({ winner: 'draw', score, stats: expect.anything() })
    expect(host.last().result).toEqual({ winner: 'draw', done: true })
  })
})

describe('startRacing: recarga del anfitrión', () => {
  it('recarga del anfitrión en plena carrera: sigue la carrera con la misma salida', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    guest.pilot = { waitMs: 0 }
    const h1 = start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().raceMs > 5000)
    const before = host.last()
    h1.stop()
    host.sent.length = 0
    host.views.length = 0
    host.times.length = 0
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    start(host, clock)
    clock.advance(TICK)
    // Mi coche vuelve donde estaba, con su recorrido.
    expect(host.last().me.car.x).toBeCloseTo(before.me.car.x, 3)
    expect(host.last().me.progress.dist).toBeCloseTo(before.me.progress.dist, 3)
    clock.until(() => host.last().phase === 'racing', 5000)
    expect(ofType(guest.sent, 'resume').length).toBeGreaterThan(0)
    // Misma salida: los relojes de carrera de los dos siguen casi iguales.
    expect(Math.abs(host.last().raceMs - guest.last().raceMs)).toBeLessThanOrEqual(40)
    expect(host.last().raceMs).toBeGreaterThan(before.raceMs)
    // No hay una cuenta atrás nueva.
    expect(host.views.some((v) => v.phase === 'countdown')).toBe(false)
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    expect(host.finish.mock.calls[0]![0].score).toBe(guest.finish.mock.calls[0]![0].score)
    expect(host.finish.mock.calls[0]![0].score).toMatch(scoreRe)
    expect(finishedOf(host)).toBeDefined()
  })

  it('el anfitrión recarga sin su sessionStorage (el enlace abierto en otra pestaña): se une a la salida del invitado, sin carrera privada', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    guest.pilot = { waitMs: 0 }
    const h1 = start(host, clock, { laps: 2 })
    start(guest, clock, { laps: 2 })
    clock.until(() => host.last().raceMs > 5000)
    const before = guest.last().raceMs
    h1.stop()
    // Pestaña nueva: nada del anfitrión en sessionStorage (ni la marca de carrera ni su coche).
    sessionStorage.removeItem(`rc-live:${MATCH}`)
    sessionStorage.removeItem(`rc-me:${MATCH}`)
    host.views.length = 0
    host.times.length = 0
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    start(host, clock, { laps: 2 })
    clock.until(() => host.last().phase === 'racing', 5000)
    // Pasado el tiempo en el que habría acabado una cuenta atrás privada.
    clock.advance(COUNTDOWN_MS + 1000)
    expect(ofType(guest.sent, 'resume').length).toBeGreaterThan(0)
    // Misma salida que el invitado: los relojes de carrera casi iguales, nunca reiniciados.
    expect(Math.abs(host.last().raceMs - guest.last().raceMs)).toBeLessThanOrEqual(40)
    for (const v of host.views.filter((v) => v.phase === 'racing')) expect(v.raceMs).toBeGreaterThan(before)
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    const hr = host.finish.mock.calls[0]![0]
    const gr = guest.finish.mock.calls[0]![0]
    expect(hr.score).toBe(gr.score)
    expect(hr.score).toMatch(scoreRe)
    // El anfitrión paga haber salido (volvió a la parrilla): gana el invitado, con los tiempos de los dos desde la misma salida.
    expect(hr.winner).toBe('opponent')
    expect(gr.winner).toBe('me')
    const t = host.last().finishTimes
    expect(t).toEqual(guest.last().finishTimes)
    if (t.host !== null) expect(t.host - t.guest!).toBeGreaterThan(3000)
  })

  it('si los resume se pierden hasta que acaba la cuenta atrás nueva del anfitrión, el invitado insiste y el anfitrión vuelve a su salida', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    guest.pilot = { waitMs: 0 }
    const h1 = start(host, clock, { laps: 2 })
    start(guest, clock, { laps: 2 })
    clock.until(() => host.last().raceMs > 5000)
    h1.stop()
    sessionStorage.removeItem(`rc-live:${MATCH}`)
    sessionStorage.removeItem(`rc-me:${MATCH}`)
    host.views.length = 0
    host.times.length = 0
    let lost = 0
    const lostUntil = clock.now() + COUNTDOWN_MS + 1500
    guest.drop = (d) => (d as Msg).t === 'resume' && clock.now() < lostUntil && ++lost > 0
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    start(host, clock, { laps: 2 })
    clock.advance(COUNTDOWN_MS + 1000)
    // Sin resume, el anfitrión dio su salida privada…
    expect(host.views.some((v) => v.phase === 'countdown')).toBe(true)
    expect(lost).toBeGreaterThan(1)
    clock.advance(2000)
    // …pero en cuanto llega uno, corre con la salida del invitado.
    expect(Math.abs(host.last().raceMs - guest.last().raceMs)).toBeLessThanOrEqual(40)
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    expect(host.finish.mock.calls[0]![0].score).toBe(guest.finish.mock.calls[0]![0].score)
    expect(host.last().finishTimes).toEqual(guest.last().finishTimes)
  })

  it('un resume en una partida nueva se ignora', () => {
    const clock = fakeClock()
    const { pair, host } = setup()
    start(host, clock)
    clock.advance(100)
    pair.inject('guest', { t: 'resume', phase: 'racing', goAgoMs: 40_000, finish: { host: null, guest: 1000 } })
    pair.inject('guest', { t: 'st', seq: 1, car: { x: 0, y: 0, vx: 0, vy: 0, angle: 0, skid: 0 }, lap: 0, dist: 0 })
    clock.advance(100)
    expect(host.last().phase).toBe('countdown')
    expect(host.last().finishTimes.guest).toBeNull()
  })
})

describe('startRacing: recarga del invitado', () => {
  it('recarga del invitado en plena carrera: vuelve donde estaba, sin cuenta atrás nueva, con la misma salida', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    guest.pilot = { waitMs: 0 }
    start(host, clock, { laps: 2 })
    const g1 = start(guest, clock, { laps: 2 })
    clock.until(() => guest.last().raceMs > 5000)
    const before = guest.last()
    g1.stop()
    guest.sent.length = 0
    guest.views.length = 0
    guest.times.length = 0
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    start(guest, clock, { laps: 2 })
    clock.advance(TICK)
    expect(guest.last().me.car.x).toBeCloseTo(before.me.car.x, 3)
    expect(guest.last().me.progress.dist).toBeCloseTo(before.me.progress.dist, 3)
    clock.until(() => guest.last().phase === 'racing', 5000)
    clock.advance(2000)
    expect(guest.views.some((v) => v.phase === 'countdown')).toBe(false)
    expect(guest.last().raceMs).toBeGreaterThan(before.raceMs)
    expect(Math.abs(host.last().raceMs - guest.last().raceMs)).toBeLessThanOrEqual(60)
    clock.until(() => host.finish.mock.calls.length > 0 && guest.finish.mock.calls.length > 0)
    expect(host.finish.mock.calls[0]![0].score).toBe(guest.finish.mock.calls[0]![0].score)
    expect(host.finish.mock.calls[0]![0].score).toMatch(scoreRe)
    expect(host.finish.mock.calls[0]![0].winner === 'me').toBe(guest.finish.mock.calls[0]![0].winner === 'opponent')
  })
})

describe('startRacing: vista tras el final y diferencia', () => {
  it('el tiempo de quien no terminó se congela al decidirse el resultado', () => {
    const clock = fakeClock()
    const { host, guest } = setup('relay', { clock, latency: 150 })
    host.pilot = { waitMs: 0 }
    start(host, clock)
    start(guest, clock)
    clock.until(() => guest.last().phase === 'over')
    const frozen = guest.last().raceMs
    clock.advance(3000)
    expect(guest.last().phase).toBe('over')
    expect(guest.last().raceMs).toBe(frozen)
  })

  it('con el rival aún en la parrilla, la diferencia no es «0,0 s»: cuenta desde que crucé la salida', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pilot = { waitMs: 0 }
    start(host, clock, { laps: 2 })
    start(guest, clock, { laps: 2 })
    clock.until(() => host.last().raceMs > 6000)
    // El invitado no se ha movido: sigue detrás de la línea de salida.
    expect(guest.last().me.progress.dist).toBeLessThan(0)
    expect(host.last().gapMs!).toBeLessThan(-4000)
    expect(guest.last().gapMs!).toBeGreaterThan(4000)
  })
})

describe('startRacing: stop', () => {
  it('stop() a mitad de carrera (lo que pasa al pulsar «Abandonar») cancela temporizadores y escuchas', () => {
    const clock = fakeClock()
    const { pair, host, guest } = setup()
    host.pilot = { waitMs: 0 }
    const h = start(host, clock)
    start(guest, clock)
    clock.until(() => host.last().raceMs > 2000)
    const before = clock.pending()
    h.stop()
    expect(clock.pending()).toBeLessThan(before)
    const views = host.views.length
    const sent = host.sent.length
    pair.inject('guest', { t: 'hi', ts: 1 })
    pair.inject('guest', { t: 'fin', ms: 100 })
    clock.advance(2000)
    expect(host.views.length).toBe(views)
    expect(host.sent.length).toBe(sent)
    expect(host.finish).not.toHaveBeenCalled()
  })

  it('stop deja el reloj sin temporizadores', () => {
    const clock = fakeClock()
    const { host } = setup()
    const c = start(host, clock)
    clock.advance(500)
    c.stop()
    expect(clock.pending()).toBe(0)
  })
})

describe('startRacing: extras', () => {
  it('en la estela del rival entra el rebufo; sin rival delante, no', () => {
    const clock = fakeClock()
    const { pair, guest } = setup()
    // El invitado corre; el anfitrión simulado va 100 u por delante, igual de rápido.
    start(guest, clock)
    let seq = 0
    const feed = (ahead: number) => {
      const c = guest.last()?.me.car
      if (!c) return
      const car = { ...c, x: c.x + Math.cos(c.angle) * ahead, y: c.y + Math.sin(c.angle) * ahead }
      pair.inject('host', stWire({ seq: ++seq, car, lap: 0, dist: 0, epoch: 'e', phase: 'racing', cd: -1 }))
    }
    pair.inject('host', stWire({ seq: ++seq, car: newCar(TRACK, 0), lap: 0, dist: -60, epoch: 'e', phase: 'countdown', cd: 100 }))
    guest.keys = { moveY: -1 }
    const run = (ms: number, ahead: number) => {
      for (let i = 0; i < ms / TICK; i++) {
        // La estela se mide contra el rival interpolado (con retraso): se compensa.
        feed(ahead + Math.hypot(guest.last()?.me.car.vx ?? 0, guest.last()?.me.car.vy ?? 0) * 0.05)
        clock.advance(TICK)
      }
    }
    run(800, 100)
    expect(guest.last().me.car.slip ?? 0).toBe(0)
    run(900, 100)
    expect(guest.last().me.car.slip).toBe(1)
    run(600, 1000)
    expect(guest.last().me.car.slip).toBe(0)
  })

  it('cuenta los choques para la sacudida y la vibración', () => {
    const clock = fakeClock()
    const { host, guest } = setup()
    start(host, clock)
    start(guest, clock)
    clock.advance(COUNTDOWN_MS + 500)
    expect(host.last().crashes ?? 0).toBe(0)
    // Todo recto: la primera curva acaba contra el muro.
    host.keys = { moveY: -1 }
    clock.until(() => (host.last().crashes ?? 0) > 0, 30_000)
    expect(host.last().crashes).toBeGreaterThan(0)
  })

  it('guarda la mejor vuelta, da la noticia y en la siguiente vuelta corre el fantasma, sin tocar la red', () => {
    localStorage.clear()
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pilot = { waitMs: 0 }
    guest.pilot = { waitMs: 0 }
    start(host, clock, { laps: 2 })
    start(guest, clock, { laps: 2 })
    clock.until(() => host.last()?.me.progress.lap === 1, 120_000)
    clock.advance(2000)
    // La primera vuelta no tiene marca con la que compararse.
    expect(host.last().lapNews).toEqual({ id: 1, ms: expect.any(Number), diffMs: null, record: false })
    expect(localStorage.getItem('rc-ghost-indianapolis-v1')).not.toBeNull()
    expect(host.last().ghost).not.toBeNull()
    expect(ofType(host.sent, 'st').some((m) => 'ghost' in m)).toBe(false)
    localStorage.clear()
  })
})

describe('startRacing: la mejor vuelta solo con vueltas corridas', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  /** Carrera a una vuelta contra una marca guardada muy lenta. */
  function raceOneLap() {
    const slow = { ms: 90_000, s: Array.from({ length: 901 }, () => [0, 0, 0]).flat() }
    localStorage.setItem('rc-ghost-indianapolis-v1', JSON.stringify(slow))
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pilot = { waitMs: 0 }
    start(host, clock, { laps: 1 })
    start(guest, clock, { laps: 1 })
    clock.until(() => host.last()?.phase === 'finished', 120_000)
    return { clock, host }
  }
  const saved = () => JSON.parse(localStorage.getItem('rc-ghost-indianapolis-v1')!) as { ms: number }

  it('la última vuelta, la que termina la carrera, cuenta: se guarda y se anuncia', () => {
    const { host } = raceOneLap()
    expect(host.last().lapNews).toMatchObject({ id: 1, record: true })
    expect(saved().ms).toBe(host.last().lapNews!.ms)
    expect(saved().ms).toBeLessThan(90_000)
  })

  it('después de la meta se sigue rodando, pero nada más cuenta', () => {
    const { clock, host } = raceOneLap()
    const news = host.last().lapNews
    const stored = localStorage.getItem('rc-ghost-indianapolis-v1')
    host.pilot = undefined
    host.keys = { moveY: -1 }
    clock.advance(20_000)
    expect(host.last().lapNews).toEqual(news)
    expect(localStorage.getItem('rc-ghost-indianapolis-v1')).toBe(stored)
    expect(host.last().ghost).toBeNull()
  })
})

describe('startRacing: una vuelta con la pestaña oculta no cuenta', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it.each(['con los temporizadores andando', 'con la pestaña congelada'])('%s: ni fantasma ni récord; la siguiente vuelta entera sí', (how) => {
    let visibility: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const show = (v: DocumentVisibilityState) => {
      visibility = v
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const clock = fakeClock()
    const { host, guest } = setup()
    host.pilot = { waitMs: 0 }
    start(host, clock, { laps: 3 })
    start(guest, clock, { laps: 3 })
    clock.until(() => (host.last()?.me.progress.dist ?? 0) > TRACK.length / 2, 60_000)
    show('hidden')
    if (how === 'con la pestaña congelada') clock.freeze(5000)
    else clock.advance(5000)
    show('visible')
    clock.until(() => host.last().me.progress.lap === 1, 120_000)
    clock.advance(1000)
    expect(localStorage.getItem('rc-ghost-indianapolis-v1')).toBeNull()
    expect(host.last().lapNews?.record ?? false).toBe(false)
    expect(host.last().ghost).toBeNull()
    clock.until(() => host.last().me.progress.lap === 2, 120_000)
    clock.advance(1000)
    expect(localStorage.getItem('rc-ghost-indianapolis-v1')).not.toBeNull()
    expect(host.last().lapNews).toMatchObject({ id: 2 })
    expect(host.last().ghost).not.toBeNull()
  })
})
