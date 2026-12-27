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

type Watched = { goals: ('own' | 'mine' | 'bot')[]; fastest: number; longestContact: number }

/**
 * Recorre `ms` mirando cada paso. Un gol en propia puerta es del mazo automático solo si es su
 * golpe el que manda el disco, que no iba hacia allí, a su portería (un disparo mío que roza no).
 */
function watch(t: ReturnType<typeof start>, ms: number, until?: () => boolean): Watched {
  const seen: Watched = { goals: [], fastest: 0, longestContact: 0 }
  let contact = 0
  let own = false
  let prev = t.views.at(-1)?.world
  for (let i = 0; i < ms / (1000 / 60) && !until?.(); i++) {
    t.clock.run(1000 / 60)
    const w = t.last().world
    const { puck, mallets } = w
    const dist = (m: { x: number; y: number }) => Math.hypot(puck.x - m.x, puck.y - m.y)
    contact = dist(mallets.guest) <= SUM_R + 1 ? contact + 1000 / 60 : 0
    seen.longestContact = Math.max(seen.longestContact, contact)
    if (prev) {
      seen.fastest = Math.max(seen.fastest, Math.hypot(mallets.guest.x - prev.mallets.guest.x, mallets.guest.y - prev.mallets.guest.y) * 60)
      const scored = w.score.host > prev.score.host ? (own ? 'own' : 'mine') : w.score.guest > prev.score.guest ? 'bot' : null
      if (scored) {
        seen.goals.push(scored)
        own = false
      } else if (Math.hypot(puck.vx - prev.puck.vx, puck.vy - prev.puck.vy) > 60) {
        const reach = SUM_R + 3 + Math.hypot(puck.vx, puck.vy) / 60
        if (dist(mallets.host) <= reach) own = false
        else if (dist(mallets.guest) <= reach) own = puck.vy < 0 && prev.puck.vy >= 0
      }
    }
    prev = w
  }
  return seen
}

/** Tope exacto, con la holgura de sumar decimales. */
const TOP = 520 + 1e-6

describe('entrenamiento de air hockey', () => {
  it('un tick: la mesa con los dos mazos y sin esperar a nadie', () => {
    const t = start()
    t.clock.run(17)
    expect(t.last()).toMatchObject({ mySide: 'host', waiting: false })
    expect(t.last().world.score).toEqual({ host: 0, guest: 0 })
  })

  it('saca cualquier disco de su campo sin pasar de 520 u/s, sin pegarse y sin metérselo nunca', () => {
    expect(BOT_SPEED).toBe(520)
    const bad: string[] = []
    // Discos sueltos en su campo que no van ya a gol, con mi mazo apartado.
    for (const x of [18, 90, 170, 250, 330, 410, 482])
      for (const y of [18, 60, 126, 250, 380])
        for (const [vx, vy] of [[0, 0], [300, 0], [-500, 100], [0, 300]]) {
          const w = initialWorld()
          w.puck = { x, y, vx: vx!, vy: vy! }
          w.pauseMs = 0
          const t = start({ x: MALLET_R, y: TABLE_H - MALLET_R }, w)
          const done = () => {
            const v = t.views.at(-1)?.world
            return !!v && (v.score.host + v.score.guest > 0 || v.puck.y > TABLE_H * 0.55)
          }
          const r = watch(t, 10_000, done)
          const what = !done() ? 'atascado' : r.goals.includes('own') || r.goals.includes('mine') ? 'en propia' : r.fastest > TOP ? 'rápido' : r.longestContact >= 700 ? 'pegado' : null
          if (what) bad.push(`${what}: (${x}, ${y}) v (${vx}, ${vy})`)
        }
    expect(bad).toEqual([])
  })

  it('peloteando contra quien le golpea desde abajo: nunca dos goles seguidos en propia puerta', () => {
    for (const aim of [-30, -12, 0, 12, 30])
      for (const home of [0.75, 0.88, 0.96]) {
        const mine = { x: TABLE_W / 2, y: TABLE_H * home }
        const t = start(mine)
        // Mi jugador de mentira: se pone detrás del disco y lo atraviesa hacia arriba.
        const move = () => {
          const w = t.views.at(-1)?.world
          if (!w) return
          const p = w.puck
          const m = w.mallets.host
          const behind = m.y > p.y + 40
          if (p.y <= TABLE_H / 2) Object.assign(mine, { x: p.x, y: TABLE_H * home })
          else if (behind && Math.abs(m.x - p.x - aim) < 25) Object.assign(mine, { x: p.x - aim, y: p.y - 60 })
          else if (behind) Object.assign(mine, { x: p.x + aim, y: p.y + 80 })
          else Object.assign(mine, { x: p.x + (m.x < p.x ? -80 : 80), y: p.y + 80 })
          return false
        }
        const r = watch(t, 180_000, () => move() ?? false)
        const where = `apunta ${aim}, espera en ${home}`
        expect(r.goals.length, where).toBeGreaterThan(0)
        expect(r.goals.join(' '), where).not.toContain('own own')
        expect(r.fastest, where).toBeLessThanOrEqual(TOP)
        expect(r.longestContact, where).toBeLessThan(700)
      }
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
