import { beforeEach, describe, expect, it } from 'vitest'
import { COUNTDOWN_MS } from '../../../src/games/racing/config'
import { ghostKey, loadGhost } from '../../../src/games/racing/ghost'
import { startRacingPractice, type PracticeRcView } from '../../../src/games/racing/practice'
import { pointAt } from '../../../src/games/racing/track'
import { TRACKS } from '../../../src/games/racing/tracks'
import { fakeClock, fakeInput } from '../court/fake-clock'

const track = TRACKS.indianapolis

function start() {
  const clock = fakeClock()
  const inp = fakeInput()
  const views: PracticeRcView[] = []
  const ctl = startRacingPractice(inp.input, 'indianapolis', (v) => views.push(v), clock)
  ctl.ready()
  const last = () => views[views.length - 1]!
  /** Conduce `ms` siguiendo la línea central. */
  const drive = (ms: number, until = () => false) => {
    for (let t = 0; t < ms && !until(); t += 1000 / 60) {
      const car = last()?.me.car
      if (car) {
        const target = pointAt(track, last().me.progress.s + 140)
        let d = Math.atan2(target.y - car.y, target.x - car.x) - car.angle
        d = Math.atan2(Math.sin(d), Math.cos(d))
        inp.set('moveX', Math.max(-1, Math.min(1, d * 3)))
      }
      inp.set('moveY', -1)
      clock.run(1000 / 60)
    }
  }
  return { clock, inp, ctl, last, drive }
}

describe('entrenamiento de carreras', () => {
  beforeEach(() => localStorage.clear())

  it('un tick: cuenta atrás, sin rival ni resultado', () => {
    const t = start()
    t.clock.run(17)
    expect(t.last()).toMatchObject({ phase: 'countdown', result: null, gapMs: null, rivals: [], recordMs: null })
  })

  it('vueltas sin límite, con el récord y el fantasma del circuito', () => {
    const t = start()
    t.clock.run(COUNTDOWN_MS)
    t.drive(240_000, () => t.last().me.progress.lap >= 5)
    const v = t.last()
    expect(v.me.progress.lap).toBeGreaterThanOrEqual(5)
    expect(v.me.progress.finishMs).toBeNull()
    expect(v.phase).toBe('racing')
    expect(localStorage.getItem(ghostKey('indianapolis'))).not.toBeNull()
    expect(v.recordMs).toBe(loadGhost('indianapolis')!.ms)
    expect(v.lapMs!).toBeLessThan(v.raceMs)
    // En la vuelta siguiente corre el fantasma.
    t.drive(2000)
    expect(t.last().ghost).not.toBeNull()
  })

  it('usa el récord ya guardado por una carrera', () => {
    localStorage.setItem(ghostKey('indianapolis'), JSON.stringify({ ms: 200, s: [0, 0, 0, 1, 1, 0, 2, 2, 0] }))
    const t = start()
    t.clock.run(17)
    expect(t.last().recordMs).toBe(200)
  })
})
