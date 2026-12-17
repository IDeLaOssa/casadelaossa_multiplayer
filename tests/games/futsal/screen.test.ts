import { describe, expect, it } from 'vitest'
import { FIELD_H, FIELD_W, keeperY } from '../../../src/games/futsal/config'
import { SCREEN_H, SCREEN_W, screenDirToWorld, screenToWorld, worldDirToScreen, worldToScreen } from '../../../src/games/futsal/screen'
import type { Side } from '../../../src/games/futsal/types'

const sides: Side[] = ['host', 'guest']

describe('mapeo mundo ↔ pantalla (campo horizontal)', () => {
  it('la pantalla mide FIELD_H × FIELD_W (1000 × 600)', () => {
    expect(SCREEN_W).toBe(FIELD_H)
    expect(SCREEN_H).toBe(FIELD_W)
  })

  it('anfitrión: pantallaX = FIELD_H − y, pantallaY = x', () => {
    expect(worldToScreen({ x: 100, y: 300 }, 'host')).toEqual({ x: FIELD_H - 300, y: 100 })
  })

  it('invitado: giro de 180° y luego el mismo mapeo', () => {
    const p = { x: 100, y: 300 }
    const flipped = { x: FIELD_W - p.x, y: FIELD_H - p.y }
    expect(worldToScreen(p, 'guest')).toEqual({ x: FIELD_H - flipped.y, y: flipped.x })
  })

  it.each(sides)('%s: ida y vuelta', (side) => {
    for (const p of [{ x: 0, y: 0 }, { x: 123, y: 456 }, { x: FIELD_W, y: FIELD_H }, { x: 599, y: 1 }]) {
      expect(screenToWorld(worldToScreen(p, side), side)).toEqual(p)
      expect(worldToScreen(screenToWorld(p, side), side)).toEqual(p)
      const d = worldDirToScreen(p.x - 50, p.y - 70, side)
      const back = screenDirToWorld(d.x, d.y, side)
      expect(back.x).toBeCloseTo(p.x - 50)
      expect(back.y).toBeCloseTo(p.y - 70)
    }
  })

  it.each(sides)('%s: su portería queda a la izquierda y la rival a la derecha', (side) => {
    const rival: Side = side === 'host' ? 'guest' : 'host'
    const mine = worldToScreen({ x: FIELD_W / 2, y: keeperY(side) }, side)
    const theirs = worldToScreen({ x: FIELD_W / 2, y: keeperY(rival) }, side)
    expect(mine.x).toBeLessThan(SCREEN_W / 2)
    expect(theirs.x).toBeGreaterThan(SCREEN_W / 2)
    expect(mine.y).toBe(SCREEN_H / 2)
    // La línea de gol propia, en el borde izquierdo.
    expect(worldToScreen({ x: 0, y: side === 'host' ? FIELD_H : 0 }, side).x).toBe(0)
  })

  it.each(sides)('%s: las direcciones siguen al mapeo de posiciones', (side) => {
    const a = { x: 200, y: 300 }
    const b = { x: 260, y: 220 }
    const sa = worldToScreen(a, side)
    const sb = worldToScreen(b, side)
    const d = worldDirToScreen(b.x - a.x, b.y - a.y, side)
    expect(d.x).toBeCloseTo(sb.x - sa.x)
    expect(d.y).toBeCloseTo(sb.y - sa.y)
  })
})
