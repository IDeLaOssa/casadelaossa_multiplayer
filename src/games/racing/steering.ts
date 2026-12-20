/** Cálculo puro de la dirección: volante en pantalla, inclinación y modo guardado. */

export type SteerMode = 'wheel' | 'tilt' | 'arrows'

const STORAGE_KEY = 'rc-steer'
const MODES: readonly SteerMode[] = ['wheel', 'tilt', 'arrows']

const WHEEL_MAX_DEG = 90
const TILT_DEAD_DEG = 4
const TILT_FULL_DEG = 35

export function loadSteerMode(): SteerMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return MODES.find((m) => m === raw) ?? 'wheel'
  } catch {
    return 'wheel'
  }
}

export function saveSteerMode(m: SteerMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, m)
  } catch {
    /* sin almacenamiento: el modo no se recuerda */
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Ángulo del volante (grados) → giro lineal de −1 a +1, limitado a ±90°. */
export function wheelSteer(angleDeg: number): number {
  return clamp(angleDeg, -WHEEL_MAX_DEG, WHEEL_MAX_DEG) / WHEEL_MAX_DEG
}

/** Ángulo del móvil en el plano de la pantalla, −180..180. Vertical en reposo = 0. */
export function tiltAngle(gx: number, gy: number): number {
  return (Math.atan2(gx, gy) * 180) / Math.PI
}

/** Inclinación (grados) → giro: zona muerta ±4°, máximo a 35°, lineal entre medias. */
export function tiltSteer(angleDeg: number): number {
  const mag = Math.abs(angleDeg)
  if (mag <= TILT_DEAD_DEG) return 0
  const v = Math.min(1, (mag - TILT_DEAD_DEG) / (TILT_FULL_DEG - TILT_DEAD_DEG))
  return Math.sign(angleDeg) * v
}

/** Paso bajo exponencial: y += (v − y)·(1 − e^(−dt/τ)). Arranca en 0. */
export function createLowPass(tauMs: number): (v: number, dtMs: number) => number {
  let y = 0
  return (v, dtMs) => {
    y += (v - y) * (1 - Math.exp(-dtMs / tauMs))
    return y
  }
}

/** Ángulo (grados, horario desde arriba, −180..180) de un punto alrededor del centro. */
export function pointerAngle(cx: number, cy: number, px: number, py: number): number {
  return (Math.atan2(px - cx, -(py - cy)) * 180) / Math.PI
}

/**
 * Ángulo del volante: el inicial más el giro del dedo alrededor del centro.
 * `startPointerAngle` va en la misma convención que `pointerAngle`.
 * El giro se normaliza a −180..180, así que cruzar ±180° no da saltos.
 */
export function wheelAngleFromPointer(
  cx: number,
  cy: number,
  px: number,
  py: number,
  startAngle: number,
  startPointerAngle: number,
): number {
  let delta = pointerAngle(cx, cy, px, py) - startPointerAngle
  delta = ((((delta + 180) % 360) + 360) % 360) - 180
  return startAngle + delta
}
