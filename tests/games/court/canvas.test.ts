// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAdaptiveCanvas } from '../../../src/games/court/canvas'
import { resetQualityMemory } from '../../../src/games/court/quality'

let frames: ((t: number) => void)[] = []
let t = 0
/** Corre `n` fotogramas separados `ms`. */
const run = (n: number, ms: number) => {
  for (let i = 0; i < n; i++) {
    t += ms
    const due = frames
    frames = []
    due.forEach((f) => f(t))
  }
}
beforeEach(() => {
  resetQualityMemory()
  frames = []
  t = 0
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []))
  vi.stubGlobal('devicePixelRatio', 2)
})
afterEach(() => vi.unstubAllGlobals())

const setup = () => {
  let size = { w: 400, h: 600 }
  const parent = document.createElement('div')
  Object.defineProperty(parent, 'clientWidth', { get: () => size.w })
  Object.defineProperty(parent, 'clientHeight', { get: () => size.h })
  const canvas = document.createElement('canvas')
  const order: string[] = []
  const scale = { zoom: 0.5, resize: vi.fn(() => order.push('resize')) }
  const changed = vi.fn(() => order.push('changed'))
  const renderer = { preRender: () => order.push('preRender'), postRender: () => order.push('postRender') }
  const scenes = { render: (r: unknown) => order.push(r === renderer ? 'render' : '?') }
  const c = createAdaptiveCanvas(parent)
  return { c, parent, canvas, scale, changed, game: { canvas, scale, renderer, scene: scenes } as never, order, setSize: (s: typeof size) => (size = s) }
}

describe('lienzo adaptable', () => {
  it('configura el juego a la escala inicial con el tamaño CSS del contenedor', () => {
    expect(setup().c.config()).toEqual({ width: 800, height: 1200, zoom: 0.5 })
  })

  it('con fotogramas lentos baja la resolución sin cambiar el tamaño CSS y avisa', () => {
    const { c, game, scale, canvas, changed } = setup()
    c.watch(game, changed)
    run(56, 40)
    expect(c.scale()).toBe(1.5)
    expect(scale.zoom).toBeCloseTo(1 / 1.5, 9)
    expect(scale.resize).toHaveBeenLastCalledWith(600, 900)
    expect([canvas.style.width, canvas.style.height]).toEqual(['400px', '600px'])
    expect(c.size()).toEqual({ w: 400, h: 600 })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  const drawn = ['resize', 'changed', 'preRender', 'render', 'postRender']

  it('tras cambiar de escala dibuja en el acto: el lienzo no se queda vacío', () => {
    const { c, game, changed, order } = setup()
    c.watch(game, changed)
    run(56, 40)
    expect(order).toEqual(drawn)
  })

  it('también cuando cambia de tamaño el contenedor', () => {
    let notify = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { notify = cb }
      observe() {}
      disconnect() {}
    })
    const { c, game, changed, order } = setup()
    c.watch(game, changed)
    notify()
    expect(order).toEqual(drawn)
  })

  it('a buen ritmo no toca nada', () => {
    const { c, game, scale, changed } = setup()
    c.watch(game, changed)
    run(300, 16)
    expect(scale.resize).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
  })

  it('destroy() deja de medir', () => {
    const { c, game, scale } = setup()
    c.watch(game, () => {})
    c.destroy()
    run(100, 40)
    expect(scale.resize).not.toHaveBeenCalled()
  })
})
