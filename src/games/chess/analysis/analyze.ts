/**
 * Orquestador del análisis: rehace la partida, pide al motor cada posición
 * (n jugadas → n + 1 posiciones) y clasifica cada jugada.
 */
import { Chess } from 'chess.js'
import type { Color } from '../logic'
import { classifyMove, moveAccuracy, type Mark } from './classify'
import { MATE_CP, type Engine, type PvLine } from './engine'

export type AnalyzedMove = {
  san: string
  uci: string
  color: Color
  fenBefore: string
  fenAfter: string
  mark: Mark
  best: string
  /** Evaluación tras la jugada, en cp desde las blancas. */
  evalAfter: number
}

const abortError = () => new DOMException('Análisis cancelado', 'AbortError')

/** Espera `p`, pero rechaza en cuanto se aborte `signal`. */
function conAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort)
        resolve(v)
      },
      (e) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      },
    )
  })
}

/** Final de partida sin jugadas: no hace falta motor. null si hay jugadas. */
function lineasFinales(chess: Chess): PvLine[] | null {
  if (chess.isCheckmate()) return [{ uci: [], cp: -MATE_CP }]
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return [{ uci: [], cp: 0 }]
  return null
}

export async function analyzeGame(
  sans: string[],
  engine: Engine,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ moves: AnalyzedMove[]; accuracy: Record<Color, number> }> {
  if (signal?.aborted) throw abortError()

  // Posiciones y jugadas en UCI (las SAN no legales cortan la partida).
  const chess = new Chess()
  const fens = [chess.fen()]
  const finales = [lineasFinales(chess)]
  const jugadas: { san: string; uci: string; color: Color }[] = []
  for (const san of sans) {
    const color: Color = chess.turn() === 'w' ? 'white' : 'black'
    let m
    try {
      m = chess.move(san)
    } catch {
      break
    }
    jugadas.push({ san: m.san, uci: m.from + m.to + (m.promotion ?? ''), color })
    fens.push(chess.fen())
    finales.push(lineasFinales(chess))
  }

  const total = fens.length
  const lineas: PvLine[][] = []
  for (let i = 0; i < total; i++) {
    lineas.push(finales[i] ?? (await conAbort(engine.analyse(fens[i]!, total), signal)))
    if (signal?.aborted) throw abortError()
    onProgress?.(i + 1, total)
  }

  const moves: AnalyzedMove[] = []
  const precisiones: Record<Color, number[]> = { white: [], black: [] }
  jugadas.forEach((j, i) => {
    const r = classifyMove({ before: lineas[i]!, after: lineas[i + 1]!, fenBefore: fens[i]!, played: j.uci })
    // Tras la jugada mueve el rival: su evaluación se pasa a las blancas.
    const cpRival = lineas[i + 1]![0]?.cp ?? 0
    const evalAfter = j.color === 'white' ? 0 - cpRival : cpRival
    moves.push({ ...j, fenBefore: fens[i]!, fenAfter: fens[i + 1]!, mark: r.mark, best: r.best, evalAfter })
    precisiones[j.color].push(moveAccuracy(r.loss))
  })

  const media = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 100)
  return { moves, accuracy: { white: media(precisiones.white), black: media(precisiones.black) } }
}
