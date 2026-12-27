// Cámara de la carrera: sigue a mi coche con zoom, mira por delante en la dirección de avance
// y se aleja algo con la velocidad. No gira. Al terminar yo, encuadra el circuito entero.

import { MAX_SPEED } from './config'
import type { RcView } from './controller'
import { pointAt } from './track'

/** Lo que se ve (u) en el lado corto de la vista con el coche parado… */
export const VIEW_SPAN_REST = 400
/** …y a máxima velocidad. */
export const VIEW_SPAN_FAST = 600
/** Adelanto: segundos de recorrido que la cámara mira por delante del coche. */
const LOOKAHEAD_S = 0.25
/** En pantalla táctil se ve más pista (la pantalla es pequeña y el pulgar reacciona peor que una tecla). */
export const VIEW_SPAN_FAST_TOUCH = 760
const LOOKAHEAD_TOUCH_S = 0.35
/** Pantalla vertical completa: a partir de este alto/ancho (con mandos táctiles). */
const TALL_RATIO = 1.3
/** Ahí el coche queda a esta fracción del alto (el centro de lo que dejan libre los mandos). */
const TALL_ANCHOR = 0.42
/** Y se acerca: el coche se veía pequeño. */
const TALL_ZOOM = 1.2
/** Al estar más cerca, de lado el coche no se aleja del centro más de esta fracción del ancho. */
const TALL_SIDE = 0.36
/** Y se mira hacia las curvas: el punto de la línea central a estos segundos de recorrido, con este peso. */
const CURVE_S = 0.6
const CURVE_WEIGHT = 0.3
/** Margen (u) alrededor del circuito al encuadrarlo entero. */
const FRAME_PAD = 60

export type Camera = { x: number; y: number; zoom: number }

/** Centro (u del mundo) y zoom (px de la vista por u) para una vista de `viewW × viewH` px. */
export function cameraFor(v: RcView, viewW: number, viewH: number, touch = false): Camera {
  const w = Math.max(1, viewW)
  const h = Math.max(1, viewH)
  if (v.phase === 'finished' || v.phase === 'over') {
    const b = v.track.bounds
    return {
      x: (b.x0 + b.x1) / 2,
      y: (b.y0 + b.y1) / 2,
      zoom: Math.min(w / (b.x1 - b.x0 + 2 * FRAME_PAD), h / (b.y1 - b.y0 + 2 * FRAME_PAD)),
    }
  }
  const c = v.me.car
  const speed = Math.hypot(c.vx, c.vy)
  const f = Math.min(1, speed / MAX_SPEED)
  const span = VIEW_SPAN_REST + ((touch ? VIEW_SPAN_FAST_TOUCH : VIEW_SPAN_FAST) - VIEW_SPAN_REST) * f
  const ahead = touch ? LOOKAHEAD_TOUCH_S : LOOKAHEAD_S
  const zoom = Math.min(w, h) / span
  // Con turbo o rebufo se corre más que MAX_SPEED: el adelanto no crece, para no sacar el coche.
  const cap = speed > MAX_SPEED ? MAX_SPEED / speed : 1
  const vx = c.vx * cap
  const vy = c.vy * cap
  if (!touch || h < w * TALL_RATIO) return { x: c.x + vx * ahead, y: c.y + vy * ahead, zoom }
  // Adónde va la pista: lo que se habrá movido la línea central en CURVE_S (marcha atrás, hacia atrás).
  const near = zoom * TALL_ZOOM
  const s = v.me.progress.s
  const here = pointAt(v.track, s)
  const along = vx * Math.cos(here.angle) + vy * Math.sin(here.angle)
  const there = pointAt(v.track, s + along * CURVE_S)
  const own = (1 - CURVE_WEIGHT) * ahead
  const side = (TALL_SIDE * w) / near
  return {
    x: c.x + Math.max(-side, Math.min(side, vx * own + (there.x - here.x) * CURVE_WEIGHT)),
    y: c.y + vy * own + (there.y - here.y) * CURVE_WEIGHT + ((0.5 - TALL_ANCHOR) * h) / near,
    zoom: near,
  }
}
