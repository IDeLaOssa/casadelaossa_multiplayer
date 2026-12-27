import { describe, expect, it } from 'vitest'
import { MALLET_R, TABLE_H, TABLE_W } from '../../../src/games/airhockey/config'
import { isLandscape, pointerToWorld, viewToWorld, worldToView } from '../../../src/games/airhockey/orient'
import { clampToHalf, type Side } from '../../../src/games/airhockey/physics'

const SIDES: Side[] = ['host', 'guest']
const myGoal = (side: Side) => ({ x: TABLE_W / 2, y: side === 'host' ? TABLE_H : 0 })
const rivalGoal = (side: Side) => myGoal(side === 'host' ? 'guest' : 'host')

describe('orientación de la mesa', () => {
  it('es horizontal solo si la vista es más ancha que alta por más de 1,2', () => {
    expect(isLandscape(664, 340)).toBe(true)
    expect(isLandscape(1280, 800)).toBe(true)
    expect(isLandscape(600, 500)).toBe(false)
    expect(isLandscape(390, 664)).toBe(false)
    expect(isLandscape(0, 0)).toBe(false)
  })
  it.each(SIDES)('%s: en vertical mi portería abajo; en horizontal, a la izquierda y la rival a la derecha', (side) => {
    expect(worldToView(myGoal(side), side, false)).toEqual({ x: TABLE_W / 2, y: TABLE_H })
    expect(worldToView(myGoal(side), side, true)).toEqual({ x: 0, y: TABLE_W / 2 })
    expect(worldToView(rivalGoal(side), side, true)).toEqual({ x: TABLE_H, y: TABLE_W / 2 })
  })
  it.each(SIDES)('%s: es un giro, no un espejo', (side) => {
    for (const land of [false, true]) {
      const o = worldToView({ x: 100, y: 200 }, side, land)
      const a = worldToView({ x: 110, y: 200 }, side, land)
      const b = worldToView({ x: 100, y: 210 }, side, land)
      // El producto vectorial de dos ejes del mundo conserva el signo al verlos.
      expect((a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)).toBeGreaterThan(0)
    }
  })
  it.each(SIDES)('%s: viewToWorld deshace worldToView', (side) => {
    for (const land of [false, true]) {
      const p = { x: 123, y: 456 }
      expect(viewToWorld(worldToView(p, side, land), side, land)).toEqual(p)
    }
  })
})

describe('del puntero al mundo', () => {
  /** Lienzo a escala 0,5: 250×450 en vertical y 450×250 en horizontal. */
  const size = (land: boolean) => (land ? { w: 450, h: 250 } : { w: 250, h: 450 })

  it.each(SIDES)('%s en horizontal: la derecha de la pantalla es hacia la portería rival', (side) => {
    const a = pointerToWorld({ x: 100, y: 100 }, size(true), side, true, false)
    const b = pointerToWorld({ x: 150, y: 100 }, size(true), side, true, false)
    expect(Math.abs(b.y - rivalGoal(side).y)).toBeLessThan(Math.abs(a.y - rivalGoal(side).y))
    expect(b.x).toBe(a.x)
  })

  it.each(SIDES)('%s: con el dedo el mazo va 34 px hacia arriba en pantalla, en las dos orientaciones', (side) => {
    for (const land of [false, true]) {
      const m = pointerToWorld({ x: 100, y: 120 }, size(land), side, land, true)
      expect(m).toEqual(pointerToWorld({ x: 100, y: 86 }, size(land), side, land, false))
    }
  })

  it.each(SIDES.flatMap((s) => [false, true].map((l) => [s, l] as const)))('%s (horizontal %s): con el dedo se llega a todos los puntos de mi mitad', (side, land) => {
    const { w, h } = size(land)
    const seen = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity }
    for (let x = 0; x <= w; x++) {
      for (let y = 0; y <= h; y++) {
        const m = clampToHalf(side, pointerToWorld({ x, y }, { w, h }, side, land, true))
        seen.minX = Math.min(seen.minX, m.x)
        seen.maxX = Math.max(seen.maxX, m.x)
        seen.minY = Math.min(seen.minY, m.y)
        seen.maxY = Math.max(seen.maxY, m.y)
      }
    }
    const own = side === 'host' ? [TABLE_H / 2 + MALLET_R, TABLE_H - MALLET_R] : [MALLET_R, TABLE_H / 2 - MALLET_R]
    expect(seen).toEqual({ minX: MALLET_R, maxX: TABLE_W - MALLET_R, minY: own[0], maxY: own[1] })
  })

  it.each(SIDES.flatMap((s) => [false, true].map((l) => [s, l] as const)))('%s (horizontal %s): un dedo junto a la línea media deja el mazo en mi mitad', (side, land) => {
    const { w, h } = size(land)
    const mid = TABLE_H / 2
    // En pantalla, la línea media y un pelo hacia la mitad rival: arriba en vertical, derecha en horizontal.
    for (const over of [-4, 0, 4, 20]) {
      const px = land ? { x: w / 2 + over, y: 125 } : { x: 125, y: h / 2 - over }
      const m = clampToHalf(side, pointerToWorld(px, { w, h }, side, land, true))
      if (side === 'host') expect(m.y).toBeGreaterThanOrEqual(mid + MALLET_R)
      else expect(m.y).toBeLessThanOrEqual(mid - MALLET_R)
    }
  })
})
