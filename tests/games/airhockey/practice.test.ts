import { describe, expect, it } from 'vitest'
import { MALLET_R, TABLE_H, TABLE_W } from '../../../src/games/airhockey/config'
import type { View } from '../../../src/games/airhockey/controller'
import { SUM_R, initialWorld } from '../../../src/games/airhockey/physics'
import { BOT_SPEED, startAirHockeyPractice } from '../../../src/games/airhockey/practice'
import { fakeClock, fakeInput } from '../court/fake-clock'

function start(pointer?: { x: number; y: number }, world?: ReturnType<typeof initialWorld>) {
  const clock = fakeClock()
  const inp = fakeInput()
  if (pointer) inp.set('pointer', 1)
  const views: View[] = []
  const ctl = startAirHockeyPractice(inp.input, () => pointer ?? null, (v) => views.push(v), clock, { world })
  ctl.ready()
  return { clock, ctl, last: () => views[views.length - 1]!, views }
}

/** Recorre `ms` mirando cada fotograma. */
function watch(t: ReturnType<typeof start>, ms: number) {
  let contact = 0
  let longestContact = 0
  let fastest = 0
  let prev = t.views[t.views.length - 1]?.world.mallets.guest
  for (let i = 0; i < ms / (1000 / 60); i++) {
    t.clock.run(1000 / 60)
    const { puck, mallets } = t.last().world
    const m = mallets.guest
    contact = Math.hypot(puck.x - m.x, puck.y - m.y) <= SUM_R + 1 ? contact + 1000 / 60 : 0
    longestContact = Math.max(longestContact, contact)
    if (prev) fastest = Math.max(fastest, Math.hypot(m.x - prev.x, m.y - prev.y) * 60)
    prev = m
  }
  return { longestContact, fastest }
}

describe('entrenamiento de air hockey', () => {
  it('un tick: la mesa con los dos mazos y sin esperar a nadie', () => {
    const t = start()
    t.clock.run(17)
    expect(t.last()).toMatchObject({ mySide: 'host', waiting: false })
    expect(t.last().world.score).toEqual({ host: 0, guest: 0 })
  })

  /** Disco suelto en el campo de arriba; se sigue hasta que pasa a mi campo o hay gol. */
  function trial(x: number, y: number, vx: number, vy: number) {
    const w = initialWorld()
    w.puck = { x, y, vx, vy }
    w.pauseMs = 0
    const t = start({ x: MALLET_R, y: TABLE_H - MALLET_R }, w)
    const worst = { longestContact: 0, fastest: 0 }
    for (let i = 0; i < 100; i++) {
      const r = watch(t, 100)
      worst.longestContact = Math.max(worst.longestContact, r.longestContact)
      worst.fastest = Math.max(worst.fastest, r.fastest)
      const { puck, score } = t.last().world
      if (score.host) return { ...worst, end: 'own-goal' as const }
      if (score.guest || puck.y > TABLE_H * 0.55) return { ...worst, end: 'out' as const }
    }
    return { ...worst, end: 'stuck' as const }
  }

  it('el mazo automático va como mucho a 520 u/s, saca el disco sin pegarse y no se mete goles', () => {
    expect(BOT_SPEED).toBe(520)
    const results: ReturnType<typeof trial>[] = []
    for (const x of [18, 90, 170, 250, 330, 410, 482])
      for (const y of [18, 60, 126, 250, 380])
        for (const [vx, vy] of [[0, 0], [300, 0], [-500, 100], [0, 300]]) results.push(trial(x, y, vx!, vy!))
    const count = (end: string) => results.filter((r) => r.end === end).length
    expect(count('stuck')).toBe(0)
    expect(count('own-goal')).toBeLessThanOrEqual(results.length * 0.03)
    expect(Math.max(...results.map((r) => r.fastest))).toBeLessThanOrEqual(BOT_SPEED + 1)
    expect(Math.max(...results.map((r) => r.longestContact))).toBeLessThan(700)
  })

  it('peloteando contra un mazo que sigue el disco: aguanta, sin pegarse ni goles propios seguidos', () => {
    const mine = { x: TABLE_W / 2, y: TABLE_H * 0.85 }
    const t = start(mine)
    let contact = 0
    for (let i = 0; i < 1800; i++) {
      const p = t.last()?.world.puck
      if (p) {
        mine.x = p.x
        // Cuando el disco está en mi campo voy a por él; si no, vuelvo atrás.
        mine.y = p.y > TABLE_H / 2 ? p.y - 10 : TABLE_H * 0.88
      }
      contact = Math.max(contact, watch(t, 100).longestContact)
    }
    expect(contact).toBeLessThan(700)
    const { score, over } = t.last().world
    expect(over).toBeNull()
    expect(score.host).toBeLessThanOrEqual(score.guest + 20)
  })

  it.each([
    [TABLE_W - 18, 18],
    [18, 18],
    [TABLE_W / 2, 18 + 6],
    [18, 300],
  ])('un disco parado en (%i, %i) no le atrapa', (x, y) => {
    const w = initialWorld()
    w.puck = { x, y, vx: 0, vy: 0 }
    w.pauseMs = 0
    const t = start({ x: MALLET_R, y: TABLE_H - MALLET_R }, w)
    let out = false
    for (let i = 0; i < 100 && !out; i++) {
      t.clock.run(100)
      const p = t.last().world.puck
      out = p.y > TABLE_H / 2 || t.last().world.score.host + t.last().world.score.guest > 0
    }
    expect(out).toBe(true)
  })

  it('pasado el marcador de una partida sigue jugando', () => {
    const w = initialWorld()
    w.score = { host: 6, guest: 0 }
    w.puck = { x: TABLE_W / 2, y: 30, vx: 0, vy: -800 }
    w.mallets.guest = { x: MALLET_R, y: 300, vx: 0, vy: 0 }
    w.pauseMs = 0
    const t = start({ x: MALLET_R, y: TABLE_H - MALLET_R }, w)
    t.clock.run(200)
    expect(t.last().world.score.host).toBe(7)
    expect(t.last().world.over).toBeNull()
    const tick = t.last().world.tick
    t.clock.run(200)
    expect(t.last().world.tick).toBeGreaterThan(tick)
  })
})
