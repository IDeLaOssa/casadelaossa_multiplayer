/**
 * Orientación de la mesa, pura: solo dibujo y entrada (la simulación y la red no saben de ella).
 * «Vista» son unidades de la mesa tal como se ven en pantalla. En vertical (500×900) mi portería
 * está abajo; en horizontal (900×500) la misma mesa girada 90° (no reflejada): mi portería a la
 * izquierda y la rival a la derecha. El invitado, además, ve la mesa girada 180°.
 */
import { LANDSCAPE_RATIO, TABLE_H, TABLE_W } from './config'
import { touchLift } from './feel'
import type { Side, Vec } from './physics'

export const isLandscape = (w: number, h: number) => w > h * LANDSCAPE_RATIO

const turnForGuest = (p: Vec, side: Side): Vec => (side === 'guest' ? { x: TABLE_W - p.x, y: TABLE_H - p.y } : { x: p.x, y: p.y })

export function worldToView(p: Vec, side: Side, landscape: boolean): Vec {
  const s = turnForGuest(p, side)
  return landscape ? { x: TABLE_H - s.y, y: s.x } : s
}

export function viewToWorld(v: Vec, side: Side, landscape: boolean): Vec {
  return turnForGuest(landscape ? { x: v.y, y: TABLE_H - v.x } : v, side)
}

/**
 * Objetivo del mazo para un puntero en `px`, en px de la mesa pintada (de tamaño `size`). Con el
 * dedo, un poco hacia arriba en pantalla; quien llama lo recorta a su mitad (`clampToHalf`).
 */
export function pointerToWorld(px: Vec, size: { w: number; h: number }, side: Side, landscape: boolean, touch: boolean): Vec {
  const y = touch ? px.y - touchLift(size.h - px.y) : px.y
  const view = { x: (px.x / size.w) * (landscape ? TABLE_H : TABLE_W), y: (y / size.h) * (landscape ? TABLE_W : TABLE_H) }
  return viewToWorld(view, side, landscape)
}
