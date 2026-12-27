import { describe, expect, it } from 'vitest'
import { RIM, SHOT_FULL_MS, SHOT_IDEAL_MS } from '../../../src/games/basketball/config'
import { AVATAR_H, HAND_H, dunkPose, fakePose, followPose, jumpPose, meterArc, meterWindow, WINDOW_MIN_PX } from '../../../src/games/basketball/pose'

describe('posturas del tiro', () => {
  it('agacha, sube con el balón sobre la cabeza y está en lo alto en el punto ideal', () => {
    expect(jumpPose(0)).toMatchObject({ lift: 0, up: false })
    expect(jumpPose(120).squash).toBeLessThan(0.9)
    const top = jumpPose(SHOT_IDEAL_MS)
    expect(top.up).toBe(true)
    expect(top.ballH).toBe(HAND_H)
    for (let ms = 0; ms <= SHOT_FULL_MS; ms += 10) expect(jumpPose(ms).lift).toBeLessThanOrEqual(top.lift)
  })
  it('al soltar baja con el brazo extendido y acaba en el suelo', () => {
    expect(followPose(0, 30)).toMatchObject({ lift: 30, up: true })
    expect(followPose(1000, 30)).toMatchObject({ lift: 0, up: false })
  })
  it('la finta es un salto corto', () => {
    expect(fakePose(110).lift).toBeGreaterThan(0)
    expect(fakePose(110).lift).toBeLessThan(jumpPose(SHOT_IDEAL_MS).lift)
  })
  it('el mate va del sitio del tiro al aro por el aire', () => {
    const from = { x: 830, y: 350 }
    expect(dunkPose(from, 0).at).toEqual(from)
    const end = dunkPose(from, 1)
    expect(Math.abs(end.at.x - RIM.x)).toBeLessThan(30)
    expect(dunkPose(from, 0.6).lift).toBeGreaterThan(jumpPose(SHOT_IDEAL_MS).lift)
    expect(end.ball).toEqual({ x: RIM.x, y: RIM.y })
  })
})

describe('medidor curvo', () => {
  it('mide máx(72 px, 1,1 × jugador en pantalla) y el grosor va en proporción', () => {
    for (const zoom of [0.4, 0.6, 1.07, 1.6]) {
      const m = meterArc({ x: 600, y: 350 }, zoom)
      expect(m.height * zoom).toBeCloseTo(Math.max(72, 1.1 * AVATAR_H * zoom), 6)
      expect(m.width / m.height).toBeCloseTo(meterArc({ x: 600, y: 350 }, 1).width / meterArc({ x: 600, y: 350 }, 1).height, 9)
    }
  })

  it('la ventana dibujada mide al menos 6 px y sigue centrada en la real', () => {
    const [a, b] = meterWindow(0.64, 0.66, 100, 0.72) // 2 u = 1,4 px
    expect((b - a) * 100 * 0.72).toBeCloseTo(WINDOW_MIN_PX, 6)
    expect(WINDOW_MIN_PX).toBeGreaterThanOrEqual(6)
    expect((a + b) / 2).toBeCloseTo(0.65, 9)
    expect(meterWindow(0.5, 0.8, 100, 1)).toEqual([0.5, 0.8])
  })

  it('mide al menos 64 px en pantalla y va al lado contrario del aro, curvado hacia fuera', () => {
    for (const zoom of [0.4, 0.6, 1, 1.6]) {
      const left = meterArc({ x: 600, y: 350 }, zoom)
      expect((left.at(0).y - left.at(1).y) * zoom).toBeGreaterThanOrEqual(64)
      expect(left.at(0).x).toBeLessThan(600)
      expect(left.at(0.5).x).toBeLessThan(left.at(0).x)
      const right = meterArc({ x: 950, y: 350 }, zoom)
      expect(right.at(0).x).toBeGreaterThan(950)
    }
  })
})
