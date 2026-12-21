/**
 * Mapeo del mundo (vertical: FIELD_W × FIELD_H, el anfitrión defiende y = FIELD_H) a la
 * pantalla (horizontal: FIELD_H × FIELD_W). Cada jugador ve su portería a la IZQUIERDA y
 * ataca hacia la derecha:
 * - anfitrión: pantallaX = FIELD_H − y, pantallaY = x;
 * - invitado: primero el giro de 180° (x → FIELD_W − x, y → FIELD_H − y) y luego lo mismo,
 *   es decir pantallaX = y, pantallaY = FIELD_W − x.
 * Solo es presentación y entrada: la física y la red siguen en coordenadas del mundo.
 */
import { FIELD_H, FIELD_W } from './config'
import type { Side, Vec } from './types'

/** Tamaño del campo en pantalla (sin márgenes). */
export const SCREEN_W = FIELD_H
export const SCREEN_H = FIELD_W

/**
 * Margen alrededor del campo (u de pantalla): a los lados para las porterías, arriba para la
 * cabeza de quien pisa la banda de arriba y abajo para la barra de carga.
 */
export const PITCH_MARGIN = { x: 34, top: 48, bottom: 24 }

// `+ 0` convierte −0 en 0 (las comparaciones de los tests y el JSON lo agradecen).
const v = (x: number, y: number): Vec => ({ x: x + 0, y: y + 0 })

export function worldToScreen(p: Vec, side: Side): Vec {
  return side === 'host' ? v(FIELD_H - p.y, p.x) : v(p.y, FIELD_W - p.x)
}

export function screenToWorld(s: Vec, side: Side): Vec {
  return side === 'host' ? v(s.y, FIELD_H - s.x) : v(FIELD_W - s.y, s.x)
}

/** Dirección (vector libre) del mundo en pantalla. */
export function worldDirToScreen(dx: number, dy: number, side: Side): Vec {
  return side === 'host' ? v(-dy, dx) : v(dy, -dx)
}

/** Dirección de pantalla (joystick, flechas) en el mundo. */
export function screenDirToWorld(dx: number, dy: number, side: Side): Vec {
  return side === 'host' ? v(dy, -dx) : v(-dy, dx)
}
