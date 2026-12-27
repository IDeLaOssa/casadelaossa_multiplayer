/**
 * Posturas del tiro (agacharse, subir, soltar, finta, bandeja, mate) y forma del medidor curvo.
 * Puro y solo de dibujo: los tiempos son ms de simulación o de reloj de quien llama.
 */
import { FAKE_STATE_MS, PLAYER_R, RIM, SHOT_IDEAL_MS } from './config'
import type { Vec } from './types'

/** Alto visible del avatar (de los pies a la coronilla). */
export const AVATAR_H = Math.round(3.6 * PLAYER_R)
/** Altura de las manos con los brazos arriba, sobre los pies. */
export const HAND_H = Math.round(AVATAR_H * 1.06)
/** Altura del balón a la cintura, al empezar a armar el tiro. */
const WAIST_H = 30
const CROUCH_MS = 150
const RAISE_MS = 320
const JUMP_FROM = 180
const JUMP_H = 30
/** Lo que dura el brazo extendido tras soltar. */
export const FOLLOW_MS = 380

export type ShotPose = {
  /** Cuánto se aplasta el cuerpo (1 = normal). */
  squash: number
  /** Altura del salto (u). */
  lift: number
  /** Brazos arriba. */
  up: boolean
  /** Altura de las manos (y del balón) sobre los pies. */
  ballH: number
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Armando el tiro a los `ms`: se agacha, sube el balón sobre la cabeza y salta (arriba en el punto ideal). */
export function jumpPose(ms: number): ShotPose {
  const crouch = ms < CROUCH_MS ? Math.sin((Math.PI / 2) * (ms / CROUCH_MS)) : 1 - clamp01((ms - CROUCH_MS) / 150)
  const squash = 1 - 0.16 * clamp01(crouch)
  const rise = clamp01((ms - JUMP_FROM) / (SHOT_IDEAL_MS - JUMP_FROM))
  // Pasado el punto ideal empieza a caer: tarde se ve.
  const fall = clamp01((ms - SHOT_IDEAL_MS - 80) / 250)
  const lift = JUMP_H * (1 - (1 - rise) * (1 - rise)) - 14 * fall
  const k = clamp01((ms - CROUCH_MS) / (RAISE_MS - CROUCH_MS))
  return { squash, lift, up: ms >= CROUCH_MS, ballH: mix(WAIST_H, HAND_H, k) }
}

/** Tras soltar (`age` ms) desde un salto de altura `lift`: brazo extendido mientras cae. */
export function followPose(age: number, lift: number): ShotPose {
  return { squash: 1, lift: lift * (1 - clamp01(age / FOLLOW_MS)), up: age < FOLLOW_MS, ballH: HAND_H }
}

/** Finta, con `left` ms por delante: amago de salto y vuelta. */
export function fakePose(left: number): ShotPose {
  const u = 1 - clamp01(left / FAKE_STATE_MS)
  const down = clamp01((u - 0.6) / 0.4)
  return { squash: 1 - 0.1 * down, lift: 12 * Math.sin(Math.PI * u), up: u < 0.75, ballH: mix(HAND_H, WAIST_H, down) }
}

/** Bandeja en la fracción `u` del vuelo: un saltito con el brazo arriba. */
export function layupPose(u: number): ShotPose {
  return { squash: 1, lift: 26 * Math.sin(Math.PI * clamp01(u)), up: true, ballH: HAND_H }
}

/**
 * Mate desde `from` en la fracción `u` del vuelo: el cuerpo vuela hasta el aro y el
 * balón (`ball`, en el suelo del dibujo) entra con la mano al final.
 */
export function dunkPose(from: Vec, u: number): ShotPose & { at: Vec; ball: Vec } {
  const t = clamp01(u)
  const side = from.x <= RIM.x ? -1 : 1
  const to = { x: RIM.x + side * 20, y: RIM.y + 58 }
  const move = 1 - (1 - t) * (1 - t)
  const at = { x: mix(from.x, to.x, move), y: mix(from.y, to.y, move) }
  const lift = t < 0.65 ? 56 * Math.sin((Math.PI / 2) * (t / 0.65)) : mix(56, 20, (t - 0.65) / 0.35)
  // En el último tramo la mano machaca: el balón baja de la mano al aro.
  const slam = clamp01((t - 0.65) / 0.35)
  const ballH = mix(HAND_H + lift, 0, slam)
  return { squash: 1, lift, up: true, ballH, at, ball: { x: mix(at.x, RIM.x, slam), y: mix(at.y, RIM.y, slam) } }
}

/** Alto del medidor: al menos estos px y este tanto del alto del jugador en pantalla. */
const METER_MIN_PX = 72
const METER_PER_PLAYER = 1.1
/** Grosor respecto del alto: el medidor se ve igual en cualquier pantalla. */
const METER_ASPECT = 0.17
/** Lo mínimo que se dibuja de la ventana verde (px), aunque la real sea más estrecha. */
export const WINDOW_MIN_PX = 7

/**
 * Medidor curvo junto a quien tira (`at`: sus pies), al lado contrario del aro y abombado hacia
 * fuera. `at(t)` es el punto del eje, de abajo (0) a arriba (1); `width` su grosor. En u de pista.
 */
export function meterArc(feet: Vec, zoom: number): { at(t: number): Vec; height: number; width: number; side: -1 | 1 } {
  const side = feet.x <= RIM.x ? -1 : 1
  const height = Math.max(METER_MIN_PX / zoom, METER_PER_PLAYER * AVATAR_H)
  const width = METER_ASPECT * height
  const gap = PLAYER_R + 12 + width / 2
  return {
    height,
    width,
    side,
    at: (t) => ({ x: feet.x + side * (gap + 0.2 * height * Math.sin(Math.PI * t)), y: feet.y - t * height }),
  }
}

/** La ventana que se dibuja (0–1): la real, ensanchada desde su centro si no llega a verse. */
export function meterWindow(g0: number, g1: number, height: number, zoom: number): [number, number] {
  const min = WINDOW_MIN_PX / (height * zoom)
  if (g1 - g0 >= min) return [g0, g1]
  const c = (g0 + g1) / 2
  return [c - min / 2, c + min / 2]
}
