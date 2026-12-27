/**
 * Cámara del fútbol sala y del baloncesto a pantalla completa. Todo puro: recibe medidas y
 * devuelve el punto del campo que queda en el centro de la vista y el zoom (px por unidad).
 * Los mandos y el marcador flotan sobre la vista: `insets` es lo que tapan por cada lado, y lo
 * demás es la «zona útil».
 */

export type Cam = { x: number; y: number; zoom: number }
export type Point = { x: number; y: number }
export type Size = { w: number; h: number }
export type Insets = { top: number; right: number; bottom: number; left: number }

/** Borde (u) alrededor del campo que cuenta al «verlo entero»: porterías y cabezas. */
export const FIT_PAD = 40
/** Lo máximo (u) que se enseña fuera del campo al seguir al jugador. */
const OUTSIDE = 60
/** Constante de tiempo del seguimiento (ms). */
const FOLLOW_MS = 180
/** Un salto mayor (u) es un saque: la cámara va directa. */
const JUMP = 400
/** Mi jugador nunca a menos de esto (px) de un borde de la zona útil. */
const KEEP_PX = 60
/** Peso de mi jugador en el foco (el resto, el balón). */
const ME_WEIGHT = 0.7
/** En táctil vertical, lo que se ve (u) en el lado corto. */
export const TOUCH_MIN_SPAN = 520
const ARROW_MARGIN = 22
/** Cuánto se adelanta el foco (u) hacia la portería o el aro que importa. */
const LEAD = 90
/** Medio tamaño (px) del indicador de portería: separación de los bordes. */
const MARKER = { x: 20, y: 26 }
/** Separación vertical mínima (px) entre el indicador de portería y la flecha del balón. */
const MARKER_GAP = 44
/** Un mando se atenúa con algo que importa a menos de esto (px). */
const COVER_MARGIN = 16

export type CourtCameraInput = {
  view: Size
  field: Size
  focus: Point
  /** Mi jugador: queda siempre visible aunque el foco tire hacia otro lado. Sin él, el foco. */
  keep?: Point
  prev: Cam | null
  dtMs: number
  insets: Insets
  /** `Infinity`: siempre el campo entero. */
  minSpan: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function courtCamera({ view, field, focus, keep = focus, prev, dtMs, insets, minSpan }: CourtCameraInput): Cam {
  const uw = Math.max(1, view.w - insets.left - insets.right)
  const uh = Math.max(1, view.h - insets.top - insets.bottom)
  const fit = Math.min(uw / (field.w + 2 * FIT_PAD), uh / (field.h + 2 * FIT_PAD))
  const zoom = Math.max(fit, Math.min(uw, uh) / minSpan)

  /**
   * Un eje: `size` del campo, `useful` px desde `start` en una vista de `full` px. `fixed` es la
   * posición (centrada) si el campo cabe; si no, se sigue a `at` con los límites del campo.
   */
  const axis = (size: number, useful: number, start: number, full: number) => {
    // Distancia (u) del centro de la vista al principio, al centro y al final de la zona útil.
    const a = (start - full / 2) / zoom
    const mid = (start + useful / 2 - full / 2) / zoom
    const b = (start + useful - full / 2) / zoom
    const fixed = size / 2 - mid
    const fits = (size + 2 * FIT_PAD) * zoom <= useful + 0.5
    const lo = -OUTSIDE - a
    const hi = size + OUTSIDE - b
    const margin = Math.min(KEEP_PX, useful / 2) / zoom
    return {
      fits,
      goal: (at: number) => (fits || lo > hi ? fixed : clamp(at - mid, lo, hi)),
      visible: (cam: number, p: number) => (fits ? cam : clamp(cam, p - (b - margin), p - (a + margin))),
    }
  }
  const ax = axis(field.w, uw, insets.left, view.w)
  const ay = axis(field.h, uh, insets.top, view.h)

  let x = ax.goal(focus.x)
  let y = ay.goal(focus.y)
  if (prev && Math.hypot(x - prev.x, y - prev.y) <= JUMP) {
    const k = 1 - Math.exp(-Math.max(0, dtMs) / FOLLOW_MS)
    if (!ax.fits) x = prev.x + (x - prev.x) * k
    if (!ay.fits) y = prev.y + (y - prev.y) * k
  }
  return { x: ax.visible(x, keep.x), y: ay.visible(y, keep.y), zoom }
}

/** Entre mi jugador (70 %) y el balón (30 %). */
export function cameraFocus(me: Point, ball: Point): Point {
  return { x: me.x * ME_WEIGHT + ball.x * (1 - ME_WEIGHT), y: me.y * ME_WEIGHT + ball.y * (1 - ME_WEIGHT) }
}

/** El foco, adelantado hacia `target` (la portería o el aro), sin pasarse de él. */
export function leadFocus(focus: Point, target: Point): Point {
  const dx = target.x - focus.x
  const dy = target.y - focus.y
  const d = Math.hypot(dx, dy)
  if (d <= LEAD) return { x: target.x, y: target.y }
  return { x: focus.x + (dx / d) * LEAD, y: focus.y + (dy / d) * LEAD }
}

/** La boca de una portería (o el aro, con `y0 = y1`) en coordenadas del campo. */
export type Goal = { x: number; y0: number; y1: number }

/**
 * Indicador en el borde de la zona útil, a la altura de la portería, cuando esta no se ve; null si
 * se ve. `avoid` es la flecha del balón, para no ponerse encima.
 */
export function goalMarker(cam: Cam, view: Size, insets: Insets, goal: Goal, avoid?: Point | null): (Point & { side: 'left' | 'right' }) | null {
  const a = fieldToScreen(cam, view, { x: goal.x, y: goal.y0 })
  const b = fieldToScreen(cam, view, { x: goal.x, y: goal.y1 })
  const x1 = view.w - insets.right
  const y1 = view.h - insets.bottom
  if (a.x >= insets.left && a.x <= x1 && b.y >= insets.top && a.y <= y1) return null
  const lo = insets.top + MARKER.y
  const hi = y1 - MARKER.y
  const x = clamp(a.x, insets.left + MARKER.x, x1 - MARKER.x)
  let y = clamp((a.y + b.y) / 2, lo, hi)
  if (avoid && Math.abs(avoid.x - x) < MARKER_GAP && Math.abs(avoid.y - y) < MARKER_GAP) {
    y = avoid.y - MARKER_GAP >= lo ? avoid.y - MARKER_GAP : avoid.y + MARKER_GAP
  }
  return { x, y, side: a.x > (insets.left + x1) / 2 ? 'right' : 'left' }
}

export type Circle = { x: number; y: number; r: number }
export type Rect = { x0: number; y0: number; x1: number; y1: number }

/** Medio tamaño (px) de lo que ocupa dibujado el indicador de portería, con su punta. */
const MARKER_HALF = { x: 10, y: 17 }

/** Si alguna de las cajas (px de la vista) queda debajo del indicador de portería. */
export function markerCovered(m: Point, bodies: Rect[]): boolean {
  return bodies.some((b) => b.x1 > m.x - MARKER_HALF.x && b.x0 < m.x + MARKER_HALF.x && b.y1 > m.y - MARKER_HALF.y && b.y0 < m.y + MARKER_HALF.y)
}

/** Qué mandos (círculos) tienen debajo, o casi, alguna de las cajas que importan. Todo en px. */
export function coveredControls(controls: Circle[], bodies: Rect[]): boolean[] {
  return controls.map((c) =>
    bodies.some((b) => Math.hypot(c.x - clamp(c.x, b.x0, b.x1), c.y - clamp(c.y, b.y0, b.y1)) <= c.r + COVER_MARGIN),
  )
}

/** Campo → px de la vista. */
export function fieldToScreen(cam: Cam, view: Size, p: Point): Point {
  return { x: (p.x - cam.x) * cam.zoom + view.w / 2, y: (p.y - cam.y) * cam.zoom + view.h / 2 }
}

/** Px de la vista → campo (la inversa de la cámara). */
export function screenToField(cam: Cam, view: Size, p: Point): Point {
  return { x: cam.x + (p.x - view.w / 2) / cam.zoom, y: cam.y + (p.y - view.h / 2) / cam.zoom }
}

/**
 * Qué tapa la pantalla y cuánto campo enseñar. `scoreBottom` y `controlsTop` son px de la vista
 * (`controlsTop` null sin mandos táctiles). Los botones solo reservan sitio en táctil vertical:
 * en horizontal y en escritorio se ve el campo entero.
 */
export function courtViewport(m: { view: Size; touch: boolean; scoreBottom: number; controlsTop: number | null }): { insets: Insets; minSpan: number } {
  const portrait = m.touch && m.view.h > m.view.w
  const bottom = portrait && m.controlsTop !== null ? Math.max(0, m.view.h - m.controlsTop) : 0
  return {
    insets: { top: Math.max(0, m.scoreBottom), right: 0, bottom, left: 0 },
    minSpan: portrait ? TOUCH_MIN_SPAN : Infinity,
  }
}

/**
 * Flecha en el borde de la zona útil hacia `target` cuando no se ve (fuera de la vista o tapado);
 * null si se ve. Posición en px de la vista y ángulo hacia él (rad, y hacia abajo).
 */
export function edgeArrow(cam: Cam, view: Size, insets: Insets, target: Point): (Point & { angle: number }) | null {
  const s = fieldToScreen(cam, view, target)
  const x1 = view.w - insets.right
  const y1 = view.h - insets.bottom
  if (s.x >= insets.left && s.x <= x1 && s.y >= insets.top && s.y <= y1) return null
  const cx = (insets.left + x1) / 2
  const cy = (insets.top + y1) / 2
  const dx = s.x - cx
  const dy = s.y - cy
  const hw = Math.max(1, (x1 - insets.left) / 2 - ARROW_MARGIN)
  const hh = Math.max(1, (y1 - insets.top) / 2 - ARROW_MARGIN)
  const k = Math.min(hw / (Math.abs(dx) || 1e-9), hh / (Math.abs(dy) || 1e-9))
  return { x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) }
}
