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
  it('salta el escalón que casi no quita píxeles: no se podría saber si ha servido', () => {
    // Presupuesto → 1,55: pasar a 1,5 solo quitaría un 6 % de píxeles.
    const q = createQuality(2, { w: 1000, h: 1250 })
    expect(q.scale).toBeCloseTo(1.549, 3)
    slow(q, 55, 30)
    expect(q.scale).toBe(1.25)
  })
  it('ignora los saltos de más de 500 ms (pestaña oculta)', () => {
    const q = createQuality(2, small)
    feed(q, 100, 16)
    expect(feed(q, 100, 501)).toBe(0)
    expect(q.scale).toBe(2)
  })
})

describe('si bajar no sirve (rAF limitado a 30 fps)', () => {
  it('prueba un escalón, vuelve al anterior y se queda', () => {
    const q = createQuality(2, small)
    expect(feed(q, 55, 33)).toBe(1)
    expect(q.scale).toBe(1.5)
    expect(feed(q, 54, 33)).toBe(0)
    expect(feed(q, 1, 33)).toBe(1)
    expect(q.scale).toBe(2)
    expect(feed(q, 2000, 33)).toBe(0)
    expect(feed(q, 2000, 100)).toBe(0)
    expect(q.scale).toBe(2)
  })
  it('mejorar menos de un 10 % no vale; un 10 % sí', () => {
    const poor = createQuality(2, small)
    feed(poor, 55, 40)
    feed(poor, 55, 36.5)
    expect(poor.scale).toBe(2)
    resetQualityMemory()
    const good = createQuality(2, small)
    feed(good, 55, 40)
    feed(good, 55, 36)
    expect(good.scale).toBe(1.25)
  })
  it('deshace solo el último escalón', () => {
    const q = createQuality(2, small)
    feed(q, 55, 100)
    feed(q, 55, 60)
    expect(q.scale).toBe(1.25)
    feed(q, 55, 60)
    expect(q.scale).toBe(1.5)
  })
  it('la sesión recuerda que no hay que volver a probar', () => {
    const q = createQuality(2, small)
    feed(q, 110, 33)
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
