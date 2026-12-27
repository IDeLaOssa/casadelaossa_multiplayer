import { describe, expect, it } from 'vitest'
import {
  FIT_PAD,
  cameraFocus,
  courtCamera,
  coveredControls,
  courtViewport,
  edgeArrow,
  goalMarker,
  markerCovered,
  leadFocus,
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

  it('en el lado de los mandos puede enseñar hasta su altura: la línea de banda queda por encima de ellos', () => {
    // Mi jugador en la banda de abajo (y = 600 es la línea).
    const i = phone({ focus: { x: 500, y: 578 }, keep: { x: 500, y: 578 } })
    const line = (cam: ReturnType<typeof courtCamera>) => fieldToScreen(cam, i.view, { x: 500, y: field.h }).y
    expect(line(courtCamera(i))).toBeLessThanOrEqual(i.view.h - i.insets.bottom)
    // Sin reservar el sitio de los mandos, la línea quedaría debajo de ellos.
    expect(line(courtCamera({ ...i, insets: { ...i.insets, bottom: 0 } }))).toBeGreaterThan(i.view.h - i.insets.bottom)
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

describe('leadFocus', () => {
  it('adelanta el foco 90 u hacia el objetivo', () => {
    expect(leadFocus({ x: 500, y: 300 }, { x: 1000, y: 300 })).toEqual({ x: 590, y: 300 })
    expect(leadFocus({ x: 500, y: 300 }, { x: 0, y: 300 })).toEqual({ x: 410, y: 300 })
    const d = leadFocus({ x: 700, y: 100 }, { x: 1000, y: 500 })
    expect(d.x).toBeCloseTo(754, 6)
    expect(d.y).toBeCloseTo(172, 6)
  })
  it('sin pasarse del objetivo cuando está cerca', () => {
    expect(leadFocus({ x: 970, y: 300 }, { x: 1000, y: 300 })).toEqual({ x: 1000, y: 300 })
    expect(leadFocus({ x: 1000, y: 300 }, { x: 1000, y: 300 })).toEqual({ x: 1000, y: 300 })
  })
  it('el cambio de sentido llega suave a la cámara, con la misma constante de tiempo', () => {
    const me = { x: 500, y: 300 }
    const attack = courtCamera(phone({ focus: leadFocus(me, { x: 1000, y: 300 }), keep: me }))
    const goal = courtCamera(phone({ focus: leadFocus(me, { x: 0, y: 300 }), keep: me }))
    const next = courtCamera(phone({ focus: leadFocus(me, { x: 0, y: 300 }), keep: me, prev: attack, dtMs: 180 }))
    expect(attack.x - goal.x).toBeCloseTo(180, 6)
    expect(attack.x - next.x).toBeCloseTo(180 * (1 - Math.exp(-1)), 6)
  })
})

describe('goalMarker', () => {
  const view = { w: 390, h: 664 }
  const insets = { top: 56, right: 0, bottom: 176, left: 0 }
  const cam = { x: 500, y: 300, zoom: 0.75 }
  const goal = { x: 1000, y0: 210, y1: 390 }

  it('nada si la portería se ve', () => {
    expect(goalMarker({ ...cam, x: 850 }, view, insets, goal)).toBeNull()
  })
  it('fuera por la derecha: en ese borde, a la altura de la portería', () => {
    const m = goalMarker(cam, view, insets, goal)!
    expect(m.x).toBeCloseTo(390 - 20, 6)
    expect(m.y).toBeCloseTo(fieldToScreen(cam, view, { x: 1000, y: 300 }).y, 6)
    expect(m.side).toBe('right')
  })
  it('fuera por la izquierda: en el borde izquierdo', () => {
    const m = goalMarker(cam, view, insets, { ...goal, x: 0 })!
    expect(m.x).toBeCloseTo(20, 6)
    expect(m.side).toBe('left')
  })
  it('no se mete bajo el marcador ni bajo los mandos', () => {
    expect(goalMarker({ ...cam, y: 900 }, view, insets, goal)!.y).toBeCloseTo(56 + 26, 6)
    expect(goalMarker({ ...cam, y: -300 }, view, insets, goal)!.y).toBeCloseTo(664 - 176 - 26, 6)
  })
  it('se aparta de la flecha del balón', () => {
    const alone = goalMarker(cam, view, insets, goal)!
    const moved = goalMarker(cam, view, insets, goal, { x: alone.x - 2, y: alone.y + 4 })!
    expect(Math.abs(moved.y - (alone.y + 4))).toBeGreaterThanOrEqual(40)
  })
})

describe('coveredControls', () => {
  const stick = { x: 72, y: 310, r: 56 }
  const button = { x: 616, y: 342, r: 40 }
  const at = (x: number, y: number) => ({ x0: x - 10, y0: y - 10, x1: x + 10, y1: y + 10 })

  it('tapado: dentro del círculo o a menos de 16 px de él', () => {
    expect(coveredControls([stick, button], [at(72, 310)])).toEqual([true, false])
    // Borde de la caja a 15 px del círculo del botón.
    expect(coveredControls([stick, button], [at(616 - 40 - 15 - 10, 342)])).toEqual([false, true])
    expect(coveredControls([stick, button], [at(616 - 40 - 17 - 10, 342)])).toEqual([false, false])
  })
  it('cuenta cualquiera de los cuerpos (mi jugador o el balón)', () => {
    expect(coveredControls([stick, button], [at(300, 100), at(610, 340)])).toEqual([false, true])
  })
  it('las esquinas de la caja no cuentan de más', () => {
    // A 45°: la distancia real a la esquina es mayor que el radio más el margen.
    expect(coveredControls([button], [at(616 - 62, 342 - 62)])).toEqual([false])
  })
})

describe('markerCovered', () => {
  const m = { x: 100, y: 100 }
  it('algo debajo o encima del indicador lo marca como tapado; lo apartado no', () => {
    expect(markerCovered(m, [{ x0: 90, y0: 90, x1: 130, y1: 140 }])).toBe(true)
    expect(markerCovered(m, [{ x0: 105, y0: 60, x1: 140, y1: 86 }])).toBe(true)
    expect(markerCovered(m, [{ x0: 130, y0: 90, x1: 150, y1: 110 }, { x0: 90, y0: 130, x1: 110, y1: 150 }])).toBe(false)
    expect(markerCovered(m, [])).toBe(false)
  })
})
