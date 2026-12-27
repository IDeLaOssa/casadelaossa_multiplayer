/** Cálculo puro de la dirección: joystick, volante en pantalla, inclinación y modo guardado. */

export type SteerMode = 'stick' | 'wheel' | 'tilt' | 'arrows'

const STORAGE_KEY = 'rc-steer'
const MODES: readonly SteerMode[] = ['stick', 'wheel', 'tilt', 'arrows']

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

/** Lo que el joystick necesita saber del coche. */
export type Heading = { angle: number; vx: number; vy: number }

/** Con esta diferencia (rad) o más entre el morro y el joystick se gira a tope; por debajo, en proporción.
 *  Con más margen el coche llega tarde a las curvas; con 0,2 las vueltas simuladas igualan a las del teclado. */
const STICK_FULL_RAD = 0.2
/** Más allá (rad), el joystick apunta casi hacia atrás: se sigue girando hacia el lado ya elegido. */
const STICK_BACK_RAD = 2.6

/** Diferencia de ángulos (rad) llevada a −π..π. */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

/**
 * Joystick de dirección: se empuja hacia donde va la pista **en la pantalla** (la cámara no gira) y
 * el coche gira hasta que el morro apunta ahí. `target` es el ángulo del joystick en la convención
 * del coche (0 = derecha, crece en el sentido de las agujas) o `null` si está suelto (recto).
 * Marcha atrás el volante del coche actúa al revés, así que se invierte: el morro siempre va hacia
 * el joystick. Guarda el lado del giro para no dudar cuando apunta justo hacia atrás.
 */
export function createStickSteer(): (target: number | null, car: Heading) => number {
  let side = 0
  return (target, car) => {
    if (target === null) {
      side = 0
      return 0
    }
    const err = wrapAngle(target - car.angle)
    if (side === 0 || Math.abs(err) < STICK_BACK_RAD) side = Math.sign(err)
    const v = Math.abs(err) < STICK_BACK_RAD ? clamp(err / STICK_FULL_RAD, -1, 1) : side
    const vlong = car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle)
    return vlong < 0 ? -v : v
  }
}

/** Menos de esto (px) desde donde se apoyó el pulgar no es una dirección. */
export const STICK_DEAD_PX = 12
/** Recorrido del mando (px): si el pulgar va más lejos, la base lo sigue y cambiar de sentido es corto. */
export const STICK_RADIUS_PX = 44

/** Base del joystick tras mover el pulgar a (px, py): lo sigue para no quedar a más de STICK_RADIUS_PX. */
export function followBase(bx: number, by: number, px: number, py: number): [number, number] {
  const d = Math.hypot(px - bx, py - by)
  if (d <= STICK_RADIUS_PX) return [bx, by]
  const k = STICK_RADIUS_PX / d
  return [px - (px - bx) * k, py - (py - by) * k]
}
