/**
 * Resolución adaptable de los juegos a pantalla completa. Puro: recibe el tiempo real entre
 * fotogramas y da la escala (px de lienzo por px CSS).
 *
 * Con la mediana por encima del límite baja escalón a escalón hasta escala 1. No se mira cada
 * paso por separado: con vsync (o rAF limitado) la mejora puede verse solo tras dos. Si al llegar
 * a 1 no se va al menos un 10 % mejor que al empezar, vuelve a la escala inicial y no prueba más
 * en la sesión; si sí, se queda en la escala más alta que dio esa mejora. Fuera de esos dos
 * retrocesos, nunca sube. La escala que sirve se recuerda para la siguiente partida.
 */

export const SCALE_STEPS = [2, 1.5, 1.25, 1, 0.75] as const
/** Píxeles de lienzo de los que no se pasa (sin bajar de escala 1 por esto). */
export const PIXEL_BUDGET = 3_000_000
/** Se mide la mediana de estos fotogramas (un tirón suelto no cuenta); si pasa de `SLOW_MS`, se baja. */
const WINDOW = 45
const SLOW_MS = 24
/** El último escalón se ve pixelado: a él solo se va si de verdad hace falta. */
const SLOWEST_MS = 40
/** La bajada ha servido si la mediana queda como mucho en esta parte de la inicial… */
const GAIN = 0.9
/** …y vale cualquier escala a menos de esto de la mejor mediana. */
const CLOSE = 1.1
/** Fotogramas que no cuentan al empezar y tras cada cambio. */
const SETTLE = 10
/** Un hueco mayor (ms) no es lentitud: la pestaña estaba oculta. */
const GAP_MS = 500

type Size = { w: number; h: number }

/** Lo aprendido en esta sesión (sin guardar): la escala que sirvió y si ya no hay que probar más. */
let remembered = Infinity
let settled = false

export const resetQualityMemory = () => {
  remembered = Infinity
  settled = false
}

const budgeted = (scale: number, { w, h }: Size) => Math.max(Math.min(scale, 1), Math.min(scale, Math.sqrt(PIXEL_BUDGET / (w * h))))

export function createQuality(dpr: number, size: Size) {
  let scale = budgeted(Math.min(2, dpr || 1, remembered), size)
  let skip = SETTLE
  let times: number[] = []
  /** Bajada en curso: escala y mediana de partida, y lo medido en cada escalón. */
  let trial: { from: number; median: number; seen: { scale: number; median: number }[] } | null = null

  const set = (next: number) => {
    scale = next
    skip = SETTLE
    times = []
  }

  const lowerStep = (median: number) => {
    const s = SCALE_STEPS.find((v) => v < scale - 1e-6)
    return s === SCALE_STEPS.at(-1) && median <= SLOWEST_MS ? undefined : s
  }

  /** Con la mediana de una ventana llena: baja, vuelve o se queda. Devuelve si cambia la escala. */
  function decide(median: number): boolean {
    if (trial) {
      trial.seen.push({ scale, median })
      if (median <= SLOW_MS) {
        remembered = scale
        trial = null
        return false
      }
      // Aún lento y por encima de 1: se sigue bajando antes de juzgar.
      if (scale > 1 + 1e-6) {
        set(lowerStep(median)!)
        return true
      }
      const { from, seen } = trial
      const start = trial.median
      trial = null
      if (median > start * GAIN) {
        settled = true
        set(from)
        return true
      }
      const best = Math.min(...seen.map((m) => m.median))
      const pick = Math.max(...seen.filter((m) => m.median <= best * CLOSE).map((m) => m.scale))
      remembered = pick
      if (pick > scale) {
        settled = true
        set(pick)
        return true
      }
      // Se queda en 1 (o menos): solo resta, si hace mucha falta, el último escalón.
      if (lowerStep(median) === undefined) {
        settled = true
        return false
      }
    }
    if (median <= SLOW_MS) return false
    const lower = lowerStep(median)
    if (lower === undefined) return false
    trial = { from: scale, median, seen: [] }
    set(lower)
    return true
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
      if (settled) return false
      times.push(ms)
      if (times.length > WINDOW) times.shift()
      if (times.length < WINDOW) return false
      return decide([...times].sort((a, b) => a - b)[WINDOW >> 1]!)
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
