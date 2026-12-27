import { describe, expect, it } from 'vitest'
import { backdrop } from '../../../src/ui/group/backdrop'

describe('estadio de fondo', () => {
  const svg = backdrop(1919, 481, 250, 'day')

  it('ningún punto de la grada cruza el borde de la baldosa', () => {
    const tile = svg.querySelector('#bg-crowd')!
    const [w, h] = [Number(tile.getAttribute('width')), Number(tile.getAttribute('height'))]
    for (const c of tile.querySelectorAll('circle')) {
      const [x, y, r] = ['cx', 'cy', 'r'].map((a) => Number(c.getAttribute(a)))
      expect(x - r).toBeGreaterThanOrEqual(0)
      expect(x + r).toBeLessThanOrEqual(w)
      expect(y - r).toBeGreaterThanOrEqual(0)
      expect(y + r).toBeLessThanOrEqual(h)
    }
  })

  it('las franjas de siega son simétricas respecto al centro (sin escalón)', () => {
    const d = svg.querySelector('.grass-stripes')!.getAttribute('d')!
    const stripes = [...d.matchAll(/M([-\d.]+) [\d.]+h([-\d.]+)L([-\d.]+) [\d.]+H([-\d.]+)z/g)].map((m) => m.slice(1).map(Number))
    const mid = 1919 / 2
    const centre = stripes.find(([top, w]) => top < mid && top + w > mid)!
    const [top, topW, lowRight, lowLeft] = centre
    expect(mid - top).toBeCloseTo(top + topW - mid, 3)
    expect(mid - lowLeft).toBeCloseTo(lowRight - mid, 3)
  })
})
