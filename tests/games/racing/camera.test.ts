import { describe, expect, it } from 'vitest'
import { newCar, type Car } from '../../../src/games/racing/car'
import { MAX_SPEED } from '../../../src/games/racing/config'
import { cameraFor } from '../../../src/games/racing/camera'
import type { RcView } from '../../../src/games/racing/controller'
import { newProgress } from '../../../src/games/racing/race'
import { pointAt } from '../../../src/games/racing/track'
import { TRACKS } from '../../../src/games/racing/tracks'

const track = TRACKS.indianapolis

/** Vista con mi coche sobre la línea central en el arco `s`, a `v` u/s en el sentido de carrera. */
function view(s: number, v: number, over: Partial<Car> = {}): RcView {
  const p = pointAt(track, s)
  const car = { ...newCar(track, 0), x: p.x, y: p.y, angle: p.angle, vx: Math.cos(p.angle) * v, vy: Math.sin(p.angle) * v, ...over }
  return { track, phase: 'racing', me: { car, progress: newProgress(track, car) } } as unknown as RcView
}

const W = 390
const H = 664
/** Dónde se ve el coche, como fracción del alto. */
const carY = (v: RcView, w = W, h = H) => {
  const c = cameraFor(v, w, h, true)
  return 0.5 + ((v.me.car.y - c.y) * c.zoom) / h
}

/** Arco de una recta larga (el rumbo no cambia en los siguientes 500 u) y de una curva. */
const bend = (s: number) => {
  let d = pointAt(track, s + 360).angle - pointAt(track, s).angle
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI))
  return d
}
const arcs = Array.from({ length: Math.floor(track.length / 10) }, (_, i) => i * 10)
const STRAIGHT = arcs.find((s) => Math.abs(bend(s)) < 0.01)!
const CURVE = arcs.find((s) => Math.abs(bend(s)) > 0.8)!

describe('cámara en pantalla vertical completa', () => {
  it('parado, el coche queda a un 42 % del alto', () => {
    expect(carY(view(STRAIGHT, 0))).toBeCloseTo(0.42, 2)
  })

  it('en apaisado, en escritorio y sin mandos táctiles sigue centrado', () => {
    const v = view(STRAIGHT, 0)
    for (const [w, h, touch] of [[664, 340, true], [1280, 800, false], [390, 664, false]] as const) {
      const c = cameraFor(v, w, h, touch)
      expect(c.x).toBeCloseTo(v.me.car.x)
      expect(c.y).toBeCloseTo(v.me.car.y)
    }
  })

  it('en curva mira hacia donde va la pista 0,6 s por delante, con un 30 % de peso', () => {
    const v = view(CURVE, 500)
    const car = v.me.car
    const c = cameraFor(v, W, H, true)
    const anchorY = c.y - (0.08 * H) / c.zoom
    const p0 = pointAt(track, v.me.progress.s)
    const p = pointAt(track, v.me.progress.s + 500 * 0.6)
    expect(c.x).toBeCloseTo(car.x + 0.7 * car.vx * 0.35 + 0.3 * (p.x - p0.x), 0)
    expect(anchorY).toBeCloseTo(car.y + 0.7 * car.vy * 0.35 + 0.3 * (p.y - p0.y), 0)
  })

  it('con turbo (más que MAX_SPEED) el adelanto no crece y el coche no se sale de la vista', () => {
    for (let s = 0; s < track.length; s += 100) {
      const v = view(s, MAX_SPEED * 1.22)
      const c = cameraFor(v, W, H, true)
      expect(Math.abs(v.me.car.x - c.x) * c.zoom).toBeLessThan(W / 2 - 20)
      const y = carY(v)
      expect(y).toBeGreaterThan(0.1)
      expect(y).toBeLessThan(0.7)
    }
  })
})
