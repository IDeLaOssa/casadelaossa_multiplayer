/**
 * Clasificación de jugadas al estilo chess.com, a partir de las líneas del
 * motor. Todo desde la perspectiva del que mueve.
 */
import { Chess } from 'chess.js'
import { materialDiff } from '../logic'
import type { PvLine } from './engine'

export type Mark = 'brilliant' | 'great' | 'inaccuracy' | 'mistake' | 'blunder' | null

/** Probabilidad de victoria (0–100) según la ventaja en cp. */
export function winPercent(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

/** Precisión (0–100) de una jugada según su pérdida en puntos de victoria. */
export function moveAccuracy(loss: number): number {
  const a = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669
  return Math.min(100, Math.max(0, a))
}

/** Material (1/3/3/5/9) del lado `w`/`b` menos el del rival. */
const balance = (fen: string, lado: 'w' | 'b') => (lado === 'w' ? 1 : -1) * materialDiff(fen)

/** Aplica una jugada UCI (`e7e8q`); false si no es legal. */
function jugarUci(chess: Chess, uci: string): boolean {
  try {
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    return true
  } catch {
    return false
  }
}

/** ¿La jugada da jaque mate? */
function daMate(fenBefore: string, played: string): boolean {
  const chess = new Chess(fenBefore)
  return jugarUci(chess, played) && chess.isCheckmate()
}

/**
 * ¿Sacrificio? El balance de material del que mueve, tras la jugada y las 4
 * primeras medias jugadas de la línea principal del motor, queda ≥ 2 puntos
 * por debajo del de antes de la jugada.
 */
function esSacrificio(fenBefore: string, played: string, linea: string[]): boolean {
  const chess = new Chess(fenBefore)
  const lado = chess.turn()
  const antes = balance(fenBefore, lado)
  if (!jugarUci(chess, played)) return false
  for (const u of linea.slice(0, 4)) if (!jugarUci(chess, u)) break
  return balance(chess.fen(), lado) <= antes - 2
}

/** Resultado esperado según los cp del que mueve: 1 gana (≥ +200), 0 tablas, −1 pierde (≤ −200). */
const categoria = (cp: number): number => (cp >= 200 ? 1 : cp <= -200 ? -1 : 0)

export function classifyMove(i: {
  before: PvLine[]
  after: PvLine[]
  fenBefore: string
  played: string
}): { mark: Mark; loss: number; cpLoss: number; best: string } {
  const mejor = i.before[0]
  if (!mejor) return { mark: null, loss: 0, cpLoss: 0, best: i.played }
  const best = mejor.uci[0] ?? i.played
  const bestCp = mejor.cp
  // Si se jugó la mejor, vale lo que valía la mejor (evita el ruido entre búsquedas);
  // si no, la evaluación de después es del rival: se niega.
  const playedCp = i.played === best || !i.after[0] ? bestCp : -i.after[0].cp
  const loss = Math.max(0, winPercent(bestCp) - winPercent(playedCp))
  const cpLoss = Math.max(0, bestCp - playedCp)
  const r = (mark: Mark) => ({ mark, loss, cpLoss, best })

  if (loss >= 20) return r('blunder')
  if (loss >= 10) return r('mistake')
  if (loss >= 5) return r('inaccuracy')
  if (cpLoss > 20) return r(null)
  // Dar mate nunca es brillante ni genial: queda sin marca.
  if (daMate(i.fenBefore, i.played)) return r(null)

  if (playedCp >= -50 && bestCp < 500 && esSacrificio(i.fenBefore, i.played, i.after[0]?.uci ?? [])) {
    return r('brilliant')
  }
  // Genial: solo si se jugó la mejor y la segunda es claramente peor o cambia el resultado esperado.
  const segunda = i.before[1]
  if (
    segunda &&
    i.played === best &&
    new Chess(i.fenBefore).moves().length >= 2 &&
    ((segunda.cp <= bestCp - 150 && segunda.cp < 300) || (categoria(segunda.cp) < categoria(bestCp) && segunda.cp <= bestCp - 50))
  ) {
    return r('great')
  }
  return r(null)
}

const NOMBRES: [Exclude<Mark, null>, string, string][] = [
  ['brilliant', 'brillante', 'brillantes'],
  ['great', 'genial', 'geniales'],
  ['inaccuracy', 'imprecisión', 'imprecisiones'],
  ['mistake', 'error', 'errores'],
  ['blunder', 'grave', 'graves'],
]

/** «Precisión: 84 % · 1 brillante · 2 geniales · 1 grave» (solo los conteos > 0). */
export function summaryText(marks: Mark[], accuracy: number): string {
  const partes = [`Precisión: ${accuracy} %`]
  for (const [m, uno, varios] of NOMBRES) {
    const n = marks.filter((x) => x === m).length
    if (n > 0) partes.push(`${n} ${n === 1 ? uno : varios}`)
  }
  return partes.join(' · ')
}
