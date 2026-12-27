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

/** Equipo que de verdad va lento: cada fotograma cuesta en proporción a los píxeles (`ms` a escala 1). */
const slow = (q: Q, n: number, ms: number) => {
  let changes = 0
  for (let i = 0; i < n; i++) if (q.frame(ms * q.scale * q.scale)) changes++
  return changes
}

describe('bajada por lentitud', () => {
  it('45 fotogramas de mediana > 24 ms bajan un escalón, tras 10 descartados', () => {
    expect(SCALE_STEPS).toEqual([2, 1.5, 1.25, 1, 0.75])
    const q = createQuality(2, small)
    expect(slow(q, 54, 30)).toBe(0)
    expect(slow(q, 1, 30)).toBe(1)
    expect(q.scale).toBe(1.5)
    // Otra vez 10 descartados y 45 medidos: ha mejorado y sigue lento, así que baja más.
    expect(slow(q, 54, 30)).toBe(0)
    expect(slow(q, 1, 30)).toBe(1)
    expect(q.scale).toBe(1.25)
  })
  it('a 24 ms o menos no baja, y no sube aunque luego vaya sobrado', () => {
    const q = createQuality(2, small)
    expect(feed(q, 500, 24)).toBe(0)
    slow(q, 600, 20)
    const low = q.scale
    expect(low).toBe(1)
    expect(feed(q, 2000, 8)).toBe(0)
    expect(q.scale).toBe(low)
  })
  it('decide con la mediana: ni un tirón de 450 ms ni muchos sueltos cambian nada', () => {
    const q = createQuality(2, small)
    feed(q, 100, 16)
    expect(q.frame(450)).toBe(false)
    for (let i = 0; i < 300; i++) expect(q.frame(i % 3 === 0 ? 450 : 16)).toBe(false)
    expect(q.scale).toBe(2)
    // Más de la mitad de la ventana lenta: ahora sí.
    expect(feed(q, 23, 30)).toBe(1)
  })
  it('a 0,75 solo se llega si a escala 1 la mediana pasa de 40 ms', () => {
    const fine = createQuality(2, small)
    slow(fine, 2000, 40)
    expect(fine.scale).toBe(1)
    resetQualityMemory()
    const bad = createQuality(2, small)
    slow(bad, 2000, 41)
    expect(bad.scale).toBe(0.75)
  })
  it('desde una escala limitada por el presupuesto va al escalón siguiente', () => {
    const q = createQuality(2, big)
    slow(q, 55, 40)
    expect(q.scale).toBe(1.5)
  })
  it('desde 1,05 por presupuesto y con 25 ms no salta a 0,75', () => {
    const size = { w: 1650, h: 1650 }
    const q = createQuality(2, size)
    expect(q.scale).toBeCloseTo(1.0497, 3)
    feed(q, 55, 25)
    expect(q.scale).toBe(1)
    feed(q, 2000, 25)
    expect(q.scale).toBeGreaterThanOrEqual(1)
  })
  it('ignora los saltos de más de 500 ms (pestaña oculta)', () => {
    const q = createQuality(2, small)
    feed(q, 100, 16)
    expect(feed(q, 100, 501)).toBe(0)
    expect(q.scale).toBe(2)
  })
})

/** Una ventana completa (10 descartados + 45) por cada tiempo: el de la escala en la que esté. */
const windows = (q: Q, ...ms: number[]) =>
  ms.map((m) => {
    feed(q, 55, m)
    return q.scale
  })

describe('bajada a prueba (vsync, rAF limitado)', () => {
  it('no se rinde en el primer escalón que no mejora: 33 → 33 → 16,7 se queda abajo', () => {
    const q = createQuality(2, small)
    expect(windows(q, 33, 33, 16.7)).toEqual([1.5, 1.25, 1.25])
    expect(feed(q, 2000, 16.7)).toBe(0)
  })
  it('33 fijo baja hasta 1, vuelve a la escala inicial y no prueba más', () => {
    const q = createQuality(2, small)
    expect(windows(q, 33, 33, 33, 33)).toEqual([1.5, 1.25, 1, 2])
    expect(feed(q, 2000, 33)).toBe(0)
    expect(feed(q, 2000, 100)).toBe(0)
    expect(q.scale).toBe(2)
  })
  it('mejorar menos de un 10 % respecto a la inicial no vale', () => {
    const q = createQuality(2, small)
    expect(windows(q, 40, 38, 37, 36.5)).toEqual([1.5, 1.25, 1, 2])
  })
  it('si mejora, se queda en la escala más alta que dio esa mejora', () => {
    const q = createQuality(2, small)
    expect(windows(q, 100, 60, 40, 39)).toEqual([1.5, 1.25, 1, 1.25])
    expect(feed(q, 2000, 40)).toBe(0)
    expect(createQuality(2, small).scale).toBe(1.25)
  })
  it('con dpr 1 solo queda 0,75: si no mejora, vuelve a 1', () => {
    const q = createQuality(1, small)
    expect(windows(q, 50, 50)).toEqual([0.75, 1])
    expect(feed(q, 2000, 90)).toBe(0)
  })
  it('la sesión recuerda que no hay que volver a probar', () => {
    const q = createQuality(2, small)
    windows(q, 33, 33, 33, 33)
    const next = createQuality(2, small)
    expect(next.scale).toBe(2)
    expect(feed(next, 1000, 100)).toBe(0)
    expect(next.scale).toBe(2)
  })
})

describe('memoria y tamaño', () => {
  it('la siguiente partida de la sesión empieza en el escalón que sirvió', () => {
    const q = createQuality(2, small)
    feed(q, 55, 60)
    feed(q, 55, 20)
    expect(q.scale).toBe(1.5)
    expect(createQuality(2, small).scale).toBe(1.5)
    expect(createQuality(1, small).scale).toBe(1)
  })
  it('un escalón que no se llegó a comprobar no se recuerda', () => {
    feed(createQuality(2, small), 55, 60)
    expect(createQuality(2, small).scale).toBe(2)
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
