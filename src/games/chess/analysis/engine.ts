/**
 * Envoltorio UCI de Stockfish en un Web Worker. Solo se crea al abrir la
 * pantalla de análisis: el motor (.js + .wasm) se descarga entonces.
 */

/** Línea del motor: jugadas en UCI y evaluación en cp desde el lado que mueve (mate = ±10 000). */
export type PvLine = { uci: string[]; cp: number }

export interface Engine {
  /** Hasta 2 líneas (MultiPV 2), la mejor primero. Las llamadas se encolan. */
  analyse(fen: string): Promise<PvLine[]>
  /** Termina el Worker y rechaza lo pendiente. */
  destroy(): void
}

export const MATE_CP = 10_000
const MOVETIME_MS = 300

const defaultWorker = () => new Worker(import.meta.env.BASE_URL + 'stockfish/stockfish-19-lite-single.js')

type Tarea = { fen: string; resolve: (l: PvLine[]) => void; reject: (e: Error) => void }

/** Lee una línea `info … multipv k score cp|mate … pv …`; null si no trae línea útil. */
function parseInfo(line: string): { k: number; pv: PvLine } | null {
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
  const p = t.indexOf('pv')
  const uci = p >= 0 ? t.slice(p + 1).filter(Boolean) : []
  return { k, pv: { uci, cp } }
}

export function createEngine(workerFactory: () => Worker = defaultWorker): Engine {
  const worker = workerFactory()
  let destruido = false
  let listo = false
  let actual: Tarea | null = null
  let lineas = new Map<number, PvLine>()
  const cola: Tarea[] = []

  const siguiente = () => {
    if (destruido || !listo || actual) return
    const t = cola.shift()
    if (!t) return
    actual = t
    lineas = new Map()
    worker.postMessage(`position fen ${t.fen}`)
    worker.postMessage(`go movetime ${MOVETIME_MS}`)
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
      if (r) lineas.set(r.k, r.pv)
    } else if (line.startsWith('bestmove')) {
      const t = actual
      actual = null
      t.resolve([...lineas.entries()].sort(([a], [b]) => a - b).map(([, l]) => l).slice(0, 2))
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
    analyse(fen) {
      if (destruido) return Promise.reject(new Error('El motor ya se ha cerrado'))
      return new Promise<PvLine[]>((resolve, reject) => {
        cola.push({ fen, resolve, reject })
        siguiente()
      })
    },
    destroy() {
      cerrar(new Error('El motor ya se ha cerrado'))
    },
  }
}
