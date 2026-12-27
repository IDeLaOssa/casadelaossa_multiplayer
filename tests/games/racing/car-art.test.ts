import { afterEach, describe, expect, it, vi } from 'vitest'
import { CAR_ART_H, CAR_ART_W, CAR_STYLE_LABEL, GHOST_PAD, carCanvas, ghostCanvas } from '../../../src/games/racing/car-art'
import type { CarStyle } from '../../../src/games/racing/track'
import { trackById } from '../../../src/games/racing/tracks'

const STYLES: CarStyle[] = ['f1', 'rally', 'rally-snow']

describe('coche por circuito', () => {
  it('Indianápolis y Mónaco: F1; Amorebieta: rally; Rovaniemi: rally de invierno', () => {
    expect(trackById('indianapolis').car).toBe('f1')
    expect(trackById('monaco').car).toBe('f1')
    expect(trackById('amorebieta').car).toBe('rally')
    expect(trackById('rovaniemi').car).toBe('rally-snow')
  })

  it('tiene nombre en español para cada estilo', () => {
    expect(CAR_STYLE_LABEL).toEqual({ f1: 'Fórmula 1', rally: 'Rally', 'rally-snow': 'Rally de invierno' })
  })
})

describe('carCanvas', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each(STYLES)('%s: lienzo más ancho que alto, en la proporción del coche con margen', (style) => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const c = carCanvas(style, 0xfacc15, 0xa16207, 192)
    expect(c.width).toBe(192)
    expect(c.width).toBeGreaterThan(c.height)
    expect(c.height).toBe(Math.round((192 * CAR_ART_H) / CAR_ART_W))
  })

  it.each(STYLES)('%s: dibuja con el color del jugador', (style) => {
    const fills: string[] = []
    let fillCalls = 0
    const ctx = new Proxy(
      {},
      {
        get: (_t, k: string) => (k === 'fill' ? () => fillCalls++ : () => {}),
        set: (_t, k: string, v: unknown) => {
          if (k === 'fillStyle') fills.push(String(v))
          return true
        },
      },
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    carCanvas(style, 0xef4444, 0x991b1b, 96)
    expect(fillCalls).toBeGreaterThan(5)
    expect(fills).toContain('#ef4444')
    expect(fills).toContain('#991b1b')
  })

  it('el rally de invierno dibuja más que el rally (focos y clavos)', () => {
    const count = (style: CarStyle) => {
      let n = 0
      const ctx = new Proxy({}, { get: (_t, k: string) => (k === 'fill' ? () => n++ : () => {}), set: () => true })
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
      carCanvas(style, 1, 2, 96)
      return n
    }
    expect(count('rally-snow')).toBeGreaterThan(count('rally'))
  })
})

describe('ghostCanvas', () => {
  afterEach(() => vi.restoreAllMocks())

  it('el coche con un contorno claro alrededor: silueta desplazada, teñida y el coche encima', () => {
    const calls: string[] = []
    const ctx = new Proxy(
      {},
      {
        get: (_t, k: string) => (...a: unknown[]) => void calls.push(k === 'drawImage' ? `img ${a[1]} ${a[2]}` : k),
        set: (_t, k: string, v: unknown) => {
          calls.push(`${k}=${String(v)}`)
          return true
        },
      },
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    const c = ghostCanvas('f1', 0xfacc15, 0xa16207, 192)
    expect(c.width).toBe(Math.round((192 * (CAR_ART_W + 2 * GHOST_PAD)) / CAR_ART_W))
    const tint = calls.indexOf('globalCompositeOperation=source-in')
    expect(tint).toBeGreaterThan(0)
    expect(calls.slice(0, tint).filter((x) => x.startsWith('img')).length).toBeGreaterThanOrEqual(8)
    expect(calls.slice(tint).filter((x) => x.startsWith('img'))).toHaveLength(1)
  })
})
