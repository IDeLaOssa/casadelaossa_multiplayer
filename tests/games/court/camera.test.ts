import { describe, expect, it } from 'vitest'
import {
  FIT_PAD,
  cameraFocus,
  courtCamera,
  courtViewport,
  edgeArrow,
  fieldToScreen,
  screenToField,
  type CourtCameraInput,
} from '../../../src/games/court/camera'

const field = { w: 1000, h: 600 }
const none = { top: 0, right: 0, bottom: 0, left: 0 }

/** Móvil vertical: marcador arriba y botones abajo, con 520 u en el lado corto. */
const phone = (over: Partial<CourtCameraInput> = {}): CourtCameraInput => ({
  view: { w: 390, h: 664 },
  field,
  focus: { x: 500, y: 300 },
  prev: null,
  dtMs: 16,
  insets: { top: 56, right: 0, bottom: 176, left: 0 },
  minSpan: 520,
  ...over,
})

/** Borde útil de la vista, en px de pantalla. */
const useful = (i: CourtCameraInput) => ({
  x0: i.insets.left,
  x1: i.view.w - i.insets.right,
  y0: i.insets.top,
  y1: i.view.h - i.insets.bottom,
})

describe('courtCamera: campo entero', () => {
  const desktop: CourtCameraInput = {
    view: { w: 1280, h: 800 },
    field,
    focus: { x: 0, y: 0 },
    prev: null,
    dtMs: 16,
    insets: { ...none, top: 60 },
    minSpan: Infinity,
  }

  it('si cabe, se centra en la zona útil y no se mueve aunque cambie el foco', () => {
    const a = courtCamera(desktop)
    expect(a.zoom).toBeCloseTo(Math.min(1280 / (1000 + 2 * FIT_PAD), 740 / (600 + 2 * FIT_PAD)), 6)
    expect(fieldToScreen(a, desktop.view, { x: 500, y: 300 })).toEqual({ x: expect.closeTo(640, 6), y: expect.closeTo(430, 6) })
    const b = courtCamera({ ...desktop, prev: a, focus: { x: 990, y: 590 } })
    expect(b).toEqual(a)
  })

  it('el zoom es el mayor entre el que lo enseña entero y el de minSpan', () => {
    expect(courtCamera(phone()).zoom).toBeCloseTo(390 / 520, 6)
    // Con un minSpan enorme manda el que cabe entero.
    expect(courtCamera(phone({ minSpan: 100_000 })).zoom).toBeCloseTo(390 / (1000 + 2 * FIT_PAD), 6)
  })
})

describe('courtCamera: seguimiento', () => {
  it('sin cámara previa apunta al foco: queda en el centro de la zona útil', () => {
    const i = phone()
    const c = courtCamera(i)
    const s = fieldToScreen(c, i.view, i.focus)
    expect(s.x).toBeCloseTo(195, 6)
    expect(s.y).toBeCloseTo((56 + (664 - 176)) / 2, 6)
  })

  it('sigue suave con constante de tiempo 180 ms', () => {
    const a = courtCamera(phone())
    const goal = courtCamera(phone({ focus: { x: 560, y: 300 } }))
    const b = courtCamera(phone({ focus: { x: 560, y: 300 }, prev: a, dtMs: 180 }))
    expect(b.x - a.x).toBeCloseTo((goal.x - a.x) * (1 - Math.exp(-1)), 6)
  })

  it('un salto de más de 400 u (saque) va directo', () => {
    const prev = { x: 0, y: 300, zoom: 1 }
    const i = phone({ focus: { x: 800, y: 300 } })
    const direct = courtCamera(i)
    expect(courtCamera({ ...i, prev, dtMs: 16 })).toEqual(direct)
  })

  it('no enseña más de 60 u fuera del campo por los lados útiles', () => {
    // El foco tira lejos; mi jugador (nunca a menos de 22 u de la banda) está pegado a la esquina.
    for (const [focus, keep] of [[{ x: -200, y: -200 }, { x: 22, y: 22 }], [{ x: 1200, y: 800 }, { x: 978, y: 578 }]] as const) {
      const i = phone({ focus, keep })
      const c = courtCamera(i)
      const u = useful(i)
      expect(screenToField(c, i.view, { x: u.x0, y: u.y0 }).x).toBeGreaterThanOrEqual(-60 - 1e-6)
      expect(screenToField(c, i.view, { x: u.x1, y: u.y1 }).x).toBeLessThanOrEqual(1060 + 1e-6)
      expect(screenToField(c, i.view, { x: u.x0, y: u.y0 }).y).toBeGreaterThanOrEqual(-60 - 1e-6)
      expect(screenToField(c, i.view, { x: u.x1, y: u.y1 }).y).toBeLessThanOrEqual(660 + 1e-6)
    }
  })

  it('en el lado de los mandos puede enseñar hasta su altura: el campo sube por encima de ellos', () => {
    const i = phone({ focus: { x: 500, y: 600 } })
    const c = courtCamera(i)
    // La banda de abajo del campo queda por encima de los botones.
    expect(fieldToScreen(c, i.view, { x: 500, y: 600 }).y).toBeLessThanOrEqual(664 - 176)
    // Y debajo se ve más allá de las 60 u.
    expect(screenToField(c, i.view, { x: 195, y: 664 }).y).toBeGreaterThan(660)
  })
})

describe('courtCamera: mi jugador siempre visible', () => {
  const check = (i: CourtCameraInput, keep: { x: number; y: number }) => {
    const c = courtCamera({ ...i, keep })
    const s = fieldToScreen(c, i.view, keep)
    const u = useful(i)
    expect(s.x).toBeGreaterThanOrEqual(u.x0 + 60 - 1e-6)
    expect(s.x).toBeLessThanOrEqual(u.x1 - 60 + 1e-6)
    expect(s.y).toBeGreaterThanOrEqual(u.y0 + 60 - 1e-6)
    expect(s.y).toBeLessThanOrEqual(u.y1 - 60 + 1e-6)
  }

  it('a ≥ 60 px de los bordes útiles aunque el foco tire hacia el balón', () => {
    check(phone({ focus: { x: 900, y: 500 } }), { x: 10, y: 10 })
    check(phone({ focus: { x: 100, y: 100 } }), { x: 995, y: 595 })
  })

  it('también con la cámara rezagada', () => {
    check(phone({ prev: { x: 700, y: 300, zoom: 0.75 }, focus: { x: 400, y: 300 }, dtMs: 1 }), { x: 320, y: 40 })
  })

  it('con una vista pequeña (320 × 568) sigue dentro', () => {
    check(phone({ view: { w: 320, h: 568 }, insets: { top: 108, right: 0, bottom: 176, left: 0 } }), { x: 0, y: 600 })
  })
})

describe('cameraFocus', () => {
  it('70 % mi jugador y 30 % el balón', () => {
    expect(cameraFocus({ x: 100, y: 200 }, { x: 200, y: 400 })).toEqual({ x: 130, y: 260 })
  })
})

describe('screenToField es la inversa de fieldToScreen', () => {
  it('ida y vuelta', () => {
    const cam = { x: 321, y: 123, zoom: 0.73 }
    const view = { w: 390, h: 664 }
    const p = { x: 40, y: 512 }
    const back = screenToField(cam, view, fieldToScreen(cam, view, p))
    expect(back.x).toBeCloseTo(p.x, 9)
    expect(back.y).toBeCloseTo(p.y, 9)
  })
})

describe('courtViewport', () => {
  it('en táctil vertical: marcador arriba, botones abajo y 520 u en el lado corto', () => {
    expect(courtViewport({ view: { w: 390, h: 664 }, touch: true, scoreBottom: 54, controlsTop: 488 })).toEqual({
      insets: { top: 54, right: 0, bottom: 176, left: 0 },
      minSpan: 520,
    })
  })
  it('en horizontal y en escritorio se ve el campo entero, sin reservar sitio abajo', () => {
    for (const v of [
      { view: { w: 664, h: 390 }, touch: true, controlsTop: 222 },
      { view: { w: 1280, h: 800 }, touch: false, controlsTop: null },
    ]) {
      expect(courtViewport({ ...v, scoreBottom: 40 })).toEqual({ insets: { top: 40, right: 0, bottom: 0, left: 0 }, minSpan: Infinity })
    }
  })
})

describe('edgeArrow', () => {
  const view = { w: 390, h: 664 }
  const insets = { top: 56, right: 0, bottom: 176, left: 0 }
  const cam = { x: 500, y: 300, zoom: 1 }

  it('sin flecha con el balón a la vista', () => {
    expect(edgeArrow(cam, view, insets, { x: 500, y: 300 })).toBeNull()
  })
  it('fuera: en el borde de la zona útil, apuntando a él', () => {
    const a = edgeArrow(cam, view, insets, { x: 900, y: 240 })!
    expect(a.x).toBeCloseTo(390 - 22, 6)
    expect(a.y).toBeCloseTo((56 + 488) / 2, 6)
    expect(a.angle).toBeCloseTo(0, 6)
  })
  it('tapado por los mandos también cuenta como fuera', () => {
    const a = edgeArrow(cam, view, insets, { x: 500, y: 540 })!
    expect(a.y).toBeCloseTo(488 - 22, 6)
    expect(a.angle).toBeCloseTo(Math.PI / 2, 6)
  })
})
