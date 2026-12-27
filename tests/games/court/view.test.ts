// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createCourtView, type Control } from '../../../src/games/court/view'

const scene = () => ({ cameras: { main: { setZoom: vi.fn(), centerOn: vi.fn() } } }) as never
const box = (x: number, y: number) => ({ x0: x - 10, y0: y - 10, x1: x + 10, y1: y + 10 })

describe('createCourtView: indicadores y mandos', () => {
  // Sin medidas en jsdom: vista de 800 × 500 con el campo entero (1000 × 600 → zoom 800/1080).
  const setup = (minSpan = Infinity, controls: Control[] = []) => {
    const parent = document.createElement('div')
    const view = createCourtView(parent, { w: 1000, h: 600 }, { x: 0, y: 0 }, () => ({
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      minSpan,
      controls,
    }))
    const follow = (me: { x: number; y: number }) =>
      view.follow(scene(), { me, ball: me, toward: me, goal: { x: 1000, y0: 210, y1: 390 }, bodies: [box(me.x, me.y)] })
    return { parent, follow }
  }

  it('atenúa el mando que tapa a mi jugador y lo devuelve al apartarse', () => {
    const el = document.createElement('button')
    // El centro del campo cae en el centro de la vista.
    const { follow } = setup(Infinity, [{ el, x: 400, y: 250, r: 40 }])
    follow({ x: 500, y: 300 })
    expect(el.classList.contains('ct-dim')).toBe(true)
    follow({ x: 100, y: 100 })
    expect(el.classList.contains('ct-dim')).toBe(false)
  })

  it('el indicador de portería sale solo cuando la portería no se ve', () => {
    const whole = setup()
    whole.follow({ x: 500, y: 300 })
    expect(whole.parent.querySelector<HTMLElement>('.ct-goal-marker')!.hidden).toBe(true)

    const zoomed = setup(300)
    zoomed.follow({ x: 100, y: 300 })
    const marker = zoomed.parent.querySelector<HTMLElement>('.ct-goal-marker')!
    expect(marker.hidden).toBe(false)
    expect(marker.dataset).toMatchObject({ kind: 'goal', side: 'right' })
  })

  it('el indicador se transparenta mientras otro jugador queda debajo', () => {
    const parent = document.createElement('div')
    const view = createCourtView(parent, { w: 1000, h: 600 }, { x: 0, y: 0 }, () => ({ insets: { top: 0, right: 0, bottom: 0, left: 0 }, minSpan: 300 }))
    const me = { x: 100, y: 300 }
    const follow = (others: { x0: number; y0: number; x1: number; y1: number }[]) =>
      view.follow(scene(), { me, ball: me, toward: me, goal: { x: 1000, y0: 210, y1: 390 }, bodies: [box(me.x, me.y)], others })
    const marker = () => parent.querySelector<HTMLElement>('.ct-goal-marker')!
    const cam = follow([])
    expect(marker().classList.contains('ct-under')).toBe(false)
    // El rival, justo en el borde derecho de la vista, donde está el indicador.
    follow([box(cam.x + 380 / cam.zoom, cam.y)])
    expect(marker().classList.contains('ct-under')).toBe(true)
    follow([])
    expect(marker().classList.contains('ct-under')).toBe(false)
  })

  it('nudge repone también el zoom: un cambio de resolución durante la micropausa no se ve', () => {
    const view = createCourtView(document.createElement('div'), { w: 1000, h: 600 }, { x: 0, y: 0 })
    const main = { setZoom: vi.fn(), centerOn: vi.fn() }
    const sc = { cameras: { main } } as never
    const cam = view.follow(sc, { me: { x: 500, y: 300 }, ball: { x: 500, y: 300 }, toward: { x: 500, y: 300 }, goal: { x: 1000, y0: 210, y1: 390 }, bodies: [] })
    main.setZoom.mockClear()
    view.nudge(sc, { x: 0, y: 0 })
    expect(main.setZoom).toHaveBeenCalledWith(cam.zoom)
  })
})
