import { beforeEach, describe, expect, it } from 'vitest'
import { PIXEL_BUDGET, SCALE_STEPS, createQuality, resetQualityMemory } from '../../../src/games/court/quality'

const small = { w: 390, h: 664 }
const big = { w: 1280, h: 800 }
type Q = ReturnType<typeof createQuality>
/** Mete `n` fotogramas de `ms`; devuelve cuántas veces cambió la escala. */
const feed = (q: Q, n: number, ms: number) => {
  let changes = 0
  for (let i = 0; i < n; i++) if (q.frame(ms)) changes++
  return changes
}
beforeEach(() => resetQualityMemory())

describe('escala inicial', () => {
  it('es min(2, dpr)', () => {
    expect(createQuality(1, small).scale).toBe(1)
    expect(createQuality(1.5, small).scale).toBe(1.5)
    expect(createQuality(3, small).scale).toBe(2)
  })
  it('el presupuesto de 3 millones de píxeles la limita, sin bajar de 1', () => {
    expect(PIXEL_BUDGET).toBe(3_000_000)
    const s = createQuality(2, big).scale
    expect(s).toBeCloseTo(Math.sqrt(3_000_000 / (1280 * 800)), 9)
    expect(createQuality(2, { w: 3840, h: 2160 }).scale).toBe(1)
    expect(createQuality(1, { w: 3840, h: 2160 }).scale).toBe(1)
  })
})

describe('bajada por lentitud', () => {
  it('45 fotogramas de media > 24 ms bajan un escalón, tras 10 descartados', () => {
    expect(SCALE_STEPS).toEqual([2, 1.5, 1.25, 1, 0.75])
    const q = createQuality(2, small)
    expect(feed(q, 54, 30)).toBe(0)
    expect(q.frame(30)).toBe(true)
    expect(q.scale).toBe(1.5)
    // Otra vez 10 descartados y 45 medidos.
    expect(feed(q, 54, 30)).toBe(0)
    expect(q.frame(30)).toBe(true)
    expect(q.scale).toBe(1.25)
  })
  it('desde una escala limitada por el presupuesto va al escalón siguiente; el suelo es 0,75', () => {
    const q = createQuality(2, big)
    feed(q, 55, 40)
    expect(q.scale).toBe(1.5)
    feed(q, 55 * 6, 40)
    expect(q.scale).toBe(0.75)
  })
  it('a 24 ms o menos no baja, y nunca sube aunque luego vaya sobrado', () => {
    const q = createQuality(2, small)
    expect(feed(q, 500, 24)).toBe(0)
    feed(q, 60, 40)
    const low = q.scale
    expect(low).toBeLessThan(2)
    expect(feed(q, 2000, 8)).toBe(0)
    expect(q.scale).toBe(low)
  })
  it('es la media de los últimos 45: un tirón suelto no basta', () => {
    const q = createQuality(2, small)
    feed(q, 300, 16)
    q.frame(300)
    expect(feed(q, 100, 16)).toBe(0)
    expect(q.scale).toBe(2)
    // Se vuelve lento: baja en cuanto la ventana lo refleja.
    expect(feed(q, 45, 30)).toBe(1)
  })
  it('ignora los saltos de más de 500 ms (pestaña oculta)', () => {
    const q = createQuality(2, small)
    feed(q, 100, 16)
    expect(feed(q, 100, 501)).toBe(0)
    expect(q.scale).toBe(2)
  })
})

describe('memoria y tamaño', () => {
  it('la siguiente partida de la sesión empieza en el escalón al que se bajó', () => {
    const q = createQuality(2, small)
    feed(q, 110, 40)
    expect(q.scale).toBe(1.25)
    expect(createQuality(2, small).scale).toBe(1.25)
    expect(createQuality(1, small).scale).toBe(1)
  })
  it('lo que limita el presupuesto no se recuerda', () => {
    createQuality(2, big)
    expect(createQuality(2, small).scale).toBe(2)
  })
  it('al agrandar la vista respeta el presupuesto, y al encogerla no sube', () => {
    const q = createQuality(2, small)
    expect(q.resize(big)).toBe(true)
    const s = q.scale
    expect(s * s * 1280 * 800).toBeCloseTo(3_000_000, 0)
    expect(q.resize(small)).toBe(false)
    expect(q.scale).toBe(s)
  })
})
