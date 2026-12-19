// Constantes de las carreras 1v1, en unidades del mundo (y crece hacia abajo).

export const TICK_HZ = 60
export const SUBSTEPS = 4

/** Vueltas de la carrera. */
export const LAPS = 3
/** Fracción de la vuelta que hay que haber recorrido para que cruzar la meta cuente. */
export const LAP_MIN_FRACTION = 0.9
/** Si el segundo no llega tanto después del primero, gana el primero. */
export const FINISH_GRACE_MS = 30_000
export const COUNTDOWN_MS = 3000

// Coche (la física completa llega en la tarea del coche; aquí las velocidades
// de las que depende que atajar nunca compense).
export const MAX_SPEED = 600 // u/s sobre pista
export const OFF_MAX_SPEED = 200 // u/s fuera de pista (hierba/arena)

/**
 * Vueltas de la carrera. Es `LAPS`, salvo en modo emuladores, donde la e2e puede
 * cambiarlas con `localStorage['rc-laps']` (entero de 1 a 5).
 */
export function raceLaps(): number {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return LAPS
  try {
    const raw = localStorage.getItem('rc-laps')
    const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0
    return n >= 1 && n <= 5 ? n : LAPS
  } catch {
    return LAPS
  }
}
