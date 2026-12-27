import { describe, expect, it } from 'vitest'
import { RIM, SHOT_FULL_MS, SHOT_IDEAL_MS } from '../../../src/games/basketball/config'
import { HAND_H, dunkPose, fakePose, followPose, jumpPose, meterArc } from '../../../src/games/basketball/pose'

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
