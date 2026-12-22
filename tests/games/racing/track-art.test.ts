import { afterEach, describe, expect, it, vi } from 'vitest'
import { pointAt, project } from '../../../src/games/racing/track'
import { cornerKerbs, drawTrackArt, gpStands, PALETTES } from '../../../src/games/racing/track-art'
import { TRACKS } from '../../../src/games/racing/tracks'

const t = TRACKS.alonso

describe('decorado del tema gp', () => {
  afterEach(() => vi.restoreAllMocks())

  it('el asfalto se pinta sobre la vuelta entera, no solo sobre la última curva', () => {
    let path = 0
    const roads: number[] = []
    const state: Record<string, unknown> = {}
    const ctx = new Proxy(state, {
      get: (o, k) => {
        if (k === 'beginPath') return () => (path = 0)
        if (k === 'lineTo') return () => path++
        if (k === 'stroke') return () => o.strokeStyle === PALETTES.gp.road && roads.push(path)
        if (k === 'createLinearGradient') return () => ({ addColorStop() {} })
        return k in o ? o[k as string] : () => {}
      },
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    drawTrackArt(t)
    expect(roads).toEqual([t.pts.length - 1])
  })

  it('hay pianos solo en las curvas y siempre por el exterior', () => {
    const kerbs = cornerKerbs(t)
    expect(kerbs.length).toBeGreaterThan(8)
    for (const k of kerbs) {
      const mid = Math.floor((k.from + k.to) / 2)
      const a = pointAt(t, t.cum[k.from]!).angle
      const b = pointAt(t, t.cum[k.to - 1]!).angle
      const m = pointAt(t, t.cum[mid]!).angle
      const turn = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))
      // En dos mitades para que una horquilla (180°) no tenga signo ambiguo. + = a derechas.
      const bend = turn(m - a) + turn(b - m)
      expect(Math.abs(bend)).toBeGreaterThan(0.2)
      expect(k.side).toBe(-Math.sign(bend))
    }
    // La recta de meta no lleva pianos.
    expect(kerbs.some((k) => t.cum[k.from]! < 100 || t.cum[k.to - 1]! > t.length - 100)).toBe(false)
  })

  it('las gradas quedan fuera de los muros y las hay junto a la meta', () => {
    const stands = gpStands(t)
    expect(stands.length).toBeGreaterThanOrEqual(4)
    const meta = pointAt(t, 0)
    expect(stands.some((s) => Math.hypot(s.x - meta.x, s.y - meta.y) < 500)).toBe(true)
    const off = t.width / 2 + t.runoff
    for (const s of stands) {
      const ca = Math.cos(s.angle)
      const sa = Math.sin(s.angle)
      for (let u = -s.len / 2; u <= s.len / 2; u += 40) {
        for (const v of [0, s.depth / 2, s.depth]) {
          const p = { x: s.x + ca * u - sa * v * s.side, y: s.y + sa * u + ca * v * s.side }
          expect(Math.abs(project(t, p).d)).toBeGreaterThan(off)
        }
      }
    }
  })
})
