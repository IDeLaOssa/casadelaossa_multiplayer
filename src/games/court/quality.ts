/**
 * Resolución adaptable de los juegos a pantalla completa. Puro: recibe el tiempo real entre
 * fotogramas y da la escala (px de lienzo por px CSS). Solo baja durante la partida, para que no
 * haya vaivenes. El escalón al que se baja se recuerda para la siguiente partida de la sesión.
 */

export const SCALE_STEPS = [2, 1.5, 1.25, 1, 0.75] as const
/** Píxeles de lienzo de los que no se pasa (sin bajar de escala 1 por esto). */
export const PIXEL_BUDGET = 3_000_000
/** Se mide la media de estos fotogramas; si pasa de `SLOW_MS`, se baja un escalón. */
const WINDOW = 45
const SLOW_MS = 24
/** Fotogramas que no cuentan al empezar y tras cada cambio. */
const SETTLE = 10
/** Un hueco mayor (ms) no es lentitud: la pestaña estaba oculta. */
const GAP_MS = 500

type Size = { w: number; h: number }

/** Escalón al que se ha bajado por lentitud en esta sesión (sin guardar). */
let remembered = Infinity

export const resetQualityMemory = () => {
  remembered = Infinity
}

const budgeted = (scale: number, { w, h }: Size) => Math.max(Math.min(scale, 1), Math.min(scale, Math.sqrt(PIXEL_BUDGET / (w * h))))

export function createQuality(dpr: number, size: Size) {
  let scale = budgeted(Math.min(2, dpr || 1, remembered), size)
  let skip = SETTLE
  let times: number[] = []
  let sum = 0

  const set = (next: number) => {
    scale = next
    skip = SETTLE
    times = []
    sum = 0
  }

  return {
    get scale() {
      return scale
    },
    /** Un fotograma que ha tardado `ms`. Devuelve si cambia la escala. */
    frame(ms: number): boolean {
      if (!(ms > 0) || ms > GAP_MS) return false
      if (skip > 0) {
        skip--
        return false
      }
      times.push(ms)
      sum += ms
      if (times.length > WINDOW) sum -= times.shift()!
      if (times.length < WINDOW || sum / WINDOW <= SLOW_MS) return false
      const lower = SCALE_STEPS.find((s) => s < scale - 1e-6)
      if (lower === undefined) return false
      remembered = lower
      set(lower)
      return true
    },
    /** La vista cambia de tamaño: puede que el presupuesto obligue a bajar. */
    resize(next: Size): boolean {
      const s = budgeted(scale, next)
      if (s >= scale - 1e-6) return false
      set(s)
      return true
    },
  }
}
