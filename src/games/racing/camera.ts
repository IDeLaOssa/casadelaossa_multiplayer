// Cámara de la carrera: sigue a mi coche con zoom, mira por delante en la dirección de avance
// y se aleja algo con la velocidad. No gira. Al terminar yo, encuadra el circuito entero.

import { MAX_SPEED } from './config'
import type { RcView } from './controller'

/** Lo que se ve (u) en el lado corto de la vista con el coche parado… */
export const VIEW_SPAN_REST = 400
/** …y a máxima velocidad. */
export const VIEW_SPAN_FAST = 600
/** Adelanto: segundos de recorrido que la cámara mira por delante del coche. */
const LOOKAHEAD_S = 0.25
/** En pantalla táctil se ve más pista (la pantalla es pequeña y el pulgar reacciona peor que una tecla). */
export const VIEW_SPAN_FAST_TOUCH = 760
const LOOKAHEAD_TOUCH_S = 0.35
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
  return { x: c.x + c.vx * ahead, y: c.y + c.vy * ahead, zoom: Math.min(w, h) / span }
}
