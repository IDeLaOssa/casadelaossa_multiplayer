import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { circuitOption, trackPreview } from '../../../src/games/racing/preview'

describe('vista previa de circuitos', () => {
  let frames: Array<() => void>
  let requested: number
  beforeEach(() => {
    frames = []
    requested = 0
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      frames.push(cb)
      requested++
      return requested
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    // Contexto 2D falso: jsdom no trae uno y el bucle solo corre si lo hay.
    const noop = () => {}
    const ctx = new Proxy({}, { get: () => noop, set: () => true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('un circuito es un canvas con aria-label con su nombre (aunque no haya contexto 2D)', () => {
    const el = trackPreview('monaco')
    expect(el.tagName).toBe('CANVAS')
    expect(el.getAttribute('aria-label')).toBe('Mónaco')
    expect(el.getAttribute('role')).toBe('img')
  })

  it.each([
    ['indianapolis', 'Fórmula 1'],
    ['monaco', 'Fórmula 1'],
    ['amorebieta', 'Rally'],
    ['rovaniemi', 'Rally de invierno'],
    ['alonso', 'Fórmula 1'],
  ] as const)('%s lleva el icono del coche «%s»', (id, label) => {
    const el = trackPreview(id)
    expect(el.getAttribute('title')).toBe(label)
  })

  it('«Al azar» pinta «?»', () => {
    const el = trackPreview('random')
    expect(el.textContent).toContain('?')
    expect(el.getAttribute('aria-label')).toBe('Al azar')
  })

  it('animar pide fotogramas y deja de pedirlos al quitarlo del DOM', () => {
    const el = trackPreview('indianapolis', { animate: true })
    document.body.append(el)
    expect(requested).toBe(1)
    frames.shift()!()
    expect(requested).toBe(2)
    el.remove()
    frames.shift()!()
    expect(requested).toBe(2)
  })

  it('sin animar no pide fotogramas', () => {
    trackPreview('rovaniemi')
    expect(requested).toBe(0)
  })

  it('la opción tiene 6 tarjetas en orden, la última «Al azar», con detalle y vista previa', () => {
    expect(circuitOption.key).toBe('circuit')
    expect(circuitOption.display).toBe('cards')
    expect(circuitOption.choices.map((c) => c.label)).toEqual(['Indianápolis', 'Mónaco', 'Amorebieta', 'Rovaniemi', 'GP Fernando Alonso', 'Al azar'])
    expect(circuitOption.choices.map((c) => c.value)).toEqual(['indianapolis', 'monaco', 'amorebieta', 'rovaniemi', 'alonso', 'random'])
    expect(circuitOption.choices[0]!.detail).toBe('Asfalto · rápido')
    expect(circuitOption.choices.every((c) => typeof c.preview === 'function')).toBe(true)
  })
})
