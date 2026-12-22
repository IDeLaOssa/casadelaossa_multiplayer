/**
 * Envoltorio UCI de Stockfish en un Web Worker. Solo se crea al abrir la
 * pantalla de análisis: el motor (.js + .wasm) se descarga entonces.
 */

/** Línea del motor: jugadas en UCI y evaluación en cp desde el lado que mueve (mate = ±10 000). */
export type PvLine = { uci: string[]; cp: number }

export interface Engine {
  /** Hasta 2 líneas (MultiPV 2), la mejor primero. Las llamadas se encolan. */
  analyse(fen: string, positions?: number): Promise<PvLine[]>
  /** Termina el Worker y rechaza lo pendiente. */
  destroy(): void
}

export const MATE_CP = 10_000
const MOVETIME_MS = 300
const MOVETIME_MIN_MS = 100
/** Presupuesto total aproximado del análisis, repartido entre las posiciones. */
const BUDGET_MS = 24_000

/** Tiempo por posición: 300 ms, o menos en partidas largas para que no pasen de ~24 s. */
export function movetimeFor(positions: number): number {
  return Math.max(MOVETIME_MIN_MS, Math.min(MOVETIME_MS, Math.floor(BUDGET_MS / Math.max(1, positions))))
}

const defaultWorker = () => new Worker(import.meta.env.BASE_URL + 'stockfish/stockfish-19-lite-single.js')

type Tarea = { fen: string; movetime: number; resolve: (l: PvLine[]) => void; reject: (e: Error) => void }

/** Lee una línea `info … multipv k score cp|mate … pv …`; null si no trae línea útil. */
function parseInfo(line: string): { k: number; depth: number; pv: PvLine } | null {
  const t = line.split(/\s+/)
  if (t[0] !== 'info') return null
  // Las cotas (upperbound/lowerbound) son evaluaciones provisionales.
  if (t.includes('upperbound') || t.includes('lowerbound')) return null
  const s = t.indexOf('score')
  if (s < 0) return null
  const tipo = t[s + 1]
  const n = Number(t[s + 2])
  if (!Number.isFinite(n)) return null
  let cp: number
  if (tipo === 'cp') cp = n
  else if (tipo === 'mate') cp = n > 0 ? MATE_CP : -MATE_CP // mate 0: el que mueve está mateado
  else return null
  const m = t.indexOf('multipv')
  const k = m >= 0 ? Number(t[m + 1]) : 1
  const d = t.indexOf('depth')
  const depth = d >= 0 && Number.isFinite(Number(t[d + 1])) ? Number(t[d + 1]) : 0
  const p = t.indexOf('pv')
  const uci = p >= 0 ? t.slice(p + 1).filter(Boolean) : []
  return { k, depth, pv: { uci, cp } }
}

/**
 * Con movetime la búsqueda puede cortarse a medias y dejar las líneas en
 * profundidades distintas. Se usan las de la mayor profundidad que tiene las
 * dos líneas; si ninguna la tiene, lo más profundo que haya de cada una.
 */
function elegir(lineas: Map<number, Map<number, PvLine>>): PvLine[] {
  const l1 = lineas.get(1)
  const l2 = lineas.get(2)
  if (l1 && l2) {
    const comunes = [...l1.keys()].filter((d) => l2.has(d))
    if (comunes.length) {
      const d = Math.max(...comunes)
      return [l1.get(d)!, l2.get(d)!]
    }
  }
  return [...lineas.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, porProf]) => porProf.get(Math.max(...porProf.keys()))!)
    .slice(0, 2)
}

export function createEngine(workerFactory: () => Worker = defaultWorker): Engine {
  const worker = workerFactory()
  let destruido = false
  let listo = false
  let actual: Tarea | null = null
  let lineas = new Map<number, Map<number, PvLine>>() // multipv → profundidad → línea
  const cola: Tarea[] = []

  const siguiente = () => {
    if (destruido || !listo || actual) return
    const t = cola.shift()
    if (!t) return
    actual = t
    lineas = new Map()
    worker.postMessage(`position fen ${t.fen}`)
    worker.postMessage(`go movetime ${t.movetime}`)
  }

  worker.onmessage = (e: MessageEvent) => {
    if (destruido) return
    const line = String(e.data)
    if (line === 'readyok') {
      listo = true
      siguiente()
      return
    }
    if (!actual) return
    if (line.startsWith('info ')) {
      const r = parseInfo(line)
      if (r) {
        const porProf = lineas.get(r.k) ?? new Map<number, PvLine>()
        porProf.set(r.depth, r.pv)
        lineas.set(r.k, porProf)
      }
    } else if (line.startsWith('bestmove')) {
      const t = actual
      actual = null
      t.resolve(elegir(lineas))
      siguiente()
    }
  }

  /** Termina el Worker y rechaza la tarea en curso y la cola. */
  const cerrar = (err: Error) => {
    if (destruido) return
    destruido = true
    worker.terminate()
    actual?.reject(err)
    actual = null
    for (const t of cola.splice(0)) t.reject(err)
  }

  // Si el motor no se descarga o se rompe, no se queda nada esperando.
  worker.onerror = (e: ErrorEvent) => cerrar(new Error(`El motor ha fallado: ${e.message ?? ''}`))

  worker.postMessage('uci')
  worker.postMessage('setoption name MultiPV value 2')
  worker.postMessage('isready')

  return {
    analyse(fen, positions = 0) {
      if (destruido) return Promise.reject(new Error('El motor ya se ha cerrado'))
      return new Promise<PvLine[]>((resolve, reject) => {
        cola.push({ fen, movetime: movetimeFor(positions), resolve, reject })
        siguiente()
      })
    },
    destroy() {
      cerrar(new Error('El motor ya se ha cerrado'))
    },
  }
}
