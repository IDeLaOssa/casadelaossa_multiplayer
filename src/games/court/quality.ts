/**
 * Resolución adaptable de los juegos a pantalla completa. Puro: recibe el tiempo real entre
 * fotogramas y da la escala (px de lienzo por px CSS). Solo baja durante la partida, para que no
 * haya vaivenes, salvo en un caso: si tras bajar no se va al menos un 10 % mejor (rAF limitado a
 * 30 fps por ahorro de batería, por ejemplo), deshace ese escalón y no vuelve a probar en la
 * sesión. El escalón que sirve se recuerda para la siguiente partida.
 */

export const SCALE_STEPS = [2, 1.5, 1.25, 1, 0.75] as const
/** Píxeles de lienzo de los que no se pasa (sin bajar de escala 1 por esto). */
export const PIXEL_BUDGET = 3_000_000
/** Se mide la mediana de estos fotogramas (un tirón suelto no cuenta); si pasa de `SLOW_MS`, se baja. */
const WINDOW = 45
const SLOW_MS = 24
/** El último escalón se ve pixelado: a él solo se va si de verdad hace falta. */
const SLOWEST_MS = 40
/** La mediana tras bajar tiene que ser como mucho esta parte de la de antes. */
const GAIN = 0.9
/** Un escalón que no quite al menos un 15 % de píxeles se salta: no se notaría si ha servido. */
const PIXEL_CUT = 0.85
/** Fotogramas que no cuentan al empezar y tras cada cambio. */
const SETTLE = 10
/** Un hueco mayor (ms) no es lentitud: la pestaña estaba oculta. */
const GAP_MS = 500

type Size = { w: number; h: number }

/** Lo aprendido en esta sesión (sin guardar): el escalón que sirvió y si bajar no sirve de nada. */
let remembered = Infinity
let useless = false

export const resetQualityMemory = () => {
  remembered = Infinity
  useless = false
}

const budgeted = (scale: number, { w, h }: Size) => Math.max(Math.min(scale, 1), Math.min(scale, Math.sqrt(PIXEL_BUDGET / (w * h))))

export function createQuality(dpr: number, size: Size) {
  let scale = budgeted(Math.min(2, dpr || 1, remembered), size)
  let skip = SETTLE
  let times: number[] = []
  /** Bajada por comprobar: de qué escala venía y con qué mediana. */
  let trial: { from: number; median: number } | null = null

  const set = (next: number) => {
    scale = next
    skip = SETTLE
    times = []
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
      if (useless) return false
      times.push(ms)
      if (times.length > WINDOW) times.shift()
      if (times.length < WINDOW) return false
      const median = [...times].sort((a, b) => a - b)[WINDOW >> 1]!
      if (trial) {
        if (median > trial.median * GAIN) {
          useless = true
          set(trial.from)
          trial = null
          return true
        }
        trial = null
        remembered = scale
      }
      if (median <= SLOW_MS) return false
      const lower = SCALE_STEPS.find((s) => (s / scale) ** 2 <= PIXEL_CUT)
      if (lower === undefined || (lower === SCALE_STEPS.at(-1) && median <= SLOWEST_MS)) return false
      trial = { from: scale, median }
      set(lower)
      return true
    },
    /** La vista cambia de tamaño: puede que el presupuesto obligue a bajar. */
    resize(next: Size): boolean {
      const s = budgeted(scale, next)
      if (s >= scale - 1e-6) return false
      // Con otro tamaño, la medida de antes ya no sirve para comparar.
      trial = null
      set(s)
      return true
    },
  }
}
