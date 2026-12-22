import { Chess, type PieceSymbol, type Square } from 'chess.js'
import type { MatchResult, MatchStats } from '../../core/contracts'
import type { Clocks } from './clock'
import { TIME_CONTROLS, type TimeControl } from './time-control'

export type Color = 'white' | 'black'

export type OutcomeReason =
  | 'checkmate' | 'stalemate' | 'repetition' | 'insufficient' | 'fifty-move'
  | 'agreed' | 'resign' | 'timeout'

export type Outcome = { winner: Color | 'draw'; reason: OutcomeReason }

/** Mensajes que viajan por `session.net`. */
export type ChessMsg =
  | { t: 'move'; san: string; spent: number }
  | { t: 'resign' }
  | { t: 'offer-draw' }
  | { t: 'accept-draw' }
  | { t: 'decline-draw' }
  | { t: 'flag'; side: Color }

/** Mensaje con el color de quien lo envió (`by` opcional solo en tests de tablas). */
export type Entry = ChessMsg & { by?: Color }

export type ChessState = {
  chess: Chess
  sans: string[]
  turn: Color
  clock: Clocks
  control: TimeControl
  lastMove: { from: Square; to: Square } | null
  pendingOffer: Color | null
  outcome: Outcome | null
}

export const other = (c: Color): Color => (c === 'white' ? 'black' : 'white')
const colorOf = (c: 'w' | 'b'): Color => (c === 'w' ? 'white' : 'black')

/** Resultado por las reglas del tablero (mate, ahogado, tablas automáticas). */
function boardOutcome(chess: Chess): Outcome | null {
  if (chess.isCheckmate()) return { winner: other(colorOf(chess.turn())), reason: 'checkmate' }
  if (chess.isStalemate()) return { winner: 'draw', reason: 'stalemate' }
  if (chess.isInsufficientMaterial()) return { winner: 'draw', reason: 'insufficient' }
  if (chess.isThreefoldRepetition()) return { winner: 'draw', reason: 'repetition' }
  if (chess.isDrawByFiftyMoves()) return { winner: 'draw', reason: 'fifty-move' }
  return null
}

/** ¿Puede `side` dar mate en teoría? No si solo tiene rey, o rey + un alfil/caballo. */
export function hasMatingMaterial(chess: Chess, side: Color): boolean {
  const c = side === 'white' ? 'w' : 'b'
  const pieces = chess.board().flat().filter((p) => p && p.color === c && p.type !== 'k')
  if (pieces.length === 0) return false
  if (pieces.length === 1 && (pieces[0]!.type === 'b' || pieces[0]!.type === 'n')) return false
  return true
}

function timeoutOutcome(chess: Chess, loser: Color): Outcome {
  const winner = other(loser)
  return { winner: hasMatingMaterial(chess, winner) ? winner : 'draw', reason: 'timeout' }
}

export function initialState(fen?: string, control: TimeControl = TIME_CONTROLS[0]!): ChessState {
  const chess = fen ? new Chess(fen) : new Chess()
  return {
    chess,
    sans: [],
    turn: colorOf(chess.turn()),
    clock: { white: control.initialMs, black: control.initialMs },
    control,
    lastMove: null,
    pendingOffer: null,
    outcome: boardOutcome(chess),
  }
}

const isColor = (v: unknown): v is Color => v === 'white' || v === 'black'

/**
 * Aplica un mensaje al estado (lo modifica y lo devuelve). Determinista: los
 * dos clientes ven el mismo registro en el mismo orden y llegan al mismo estado.
 * Los mensajes inválidos, fuera de turno o tras el final se ignoran.
 */
export function applyEntry(s: ChessState, e: Entry): ChessState {
  if (s.outcome || !e || typeof e !== 'object') return s
  const by = e.by
  switch (e.t) {
    case 'move': {
      if (typeof e.san !== 'string' || typeof e.spent !== 'number' || !Number.isFinite(e.spent) || e.spent < 0) return s
      if (by !== undefined && by !== s.turn) return s
      let m
      try {
        m = s.chess.move(e.san)
      } catch {
        return s
      }
      const mover = s.turn
      s.sans.push(m.san)
      s.lastMove = { from: m.from, to: m.to }
      s.pendingOffer = null
      s.turn = colorOf(s.chess.turn())
      const left = s.clock[mover] - e.spent
      if (left <= 0) {
        s.clock[mover] = 0
        s.outcome = timeoutOutcome(s.chess, mover)
        return s
      }
      s.clock[mover] = left + s.control.incrementMs
      s.outcome = boardOutcome(s.chess)
      return s
    }
    case 'resign':
      if (isColor(by)) s.outcome = { winner: other(by), reason: 'resign' }
      return s
    case 'offer-draw':
    case 'accept-draw':
    case 'decline-draw': {
      if (!isColor(by)) return s
      const r = stepOffer(s.pendingOffer, e)
      s.pendingOffer = r.pending as Color | null
      if (r.agreed) s.outcome = { winner: 'draw', reason: 'agreed' }
      return s
    }
    case 'flag':
      // Solo cuenta si se le acaba al lado que tiene el turno (si ya movió, llegó a tiempo).
      if (isColor(e.side) && e.side === s.turn) {
        s.clock[e.side] = 0
        s.outcome = timeoutOutcome(s.chess, e.side)
      }
      return s
    default:
      return s
  }
}

type Pending = Color | 'any' | null

/**
 * Un paso de la negociación de tablas. Una jugada anula la oferta; aceptar o
 * rechazar solo vale ante una oferta pendiente del otro lado ('any' o sin `by`
 * = remitente desconocido, se admite).
 */
function stepOffer(p: Pending, m: Entry): { pending: Pending; agreed: boolean } {
  const answerable = p !== null && (p === 'any' || m.by === undefined || m.by !== p)
  switch (m.t) {
    case 'move': return { pending: null, agreed: false }
    case 'offer-draw': return { pending: m.by ?? 'any', agreed: false }
    case 'accept-draw': return answerable ? { pending: null, agreed: true } : { pending: p, agreed: false }
    case 'decline-draw': return { pending: answerable ? null : p, agreed: false }
    default: return { pending: p, agreed: false }
  }
}

/** Reconstruye el estado completo a partir del registro de mensajes. */
export function rebuild(entries: Entry[], fen?: string, control?: TimeControl): ChessState {
  return entries.reduce(applyEntry, initialState(fen, control))
}

/** Reproduce una lista de jugadas SAN; lanza si alguna es ilegal. */
export function replay(sans: string[], fen?: string, control?: TimeControl): ChessState {
  const s = initialState(fen, control)
  for (const san of sans) {
    const before = s.sans.length
    applyEntry(s, { t: 'move', san, spent: 0 })
    if (s.sans.length === before) throw new Error(`jugada ilegal: ${san}`)
  }
  return s
}

/** ¿Hay tablas acordadas? Solo si una aceptación sigue a una oferta pendiente del otro lado. */
export function drawAgreed(messages: Entry[]): boolean {
  let p: Pending = null
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue
    const r = stepOffer(p, m)
    if (r.agreed) return true
    p = r.pending
  }
  return false
}

const SCORE: Partial<Record<OutcomeReason, string>> = {
  checkmate: 'Jaque mate',
  stalemate: 'Tablas por ahogado',
  repetition: 'Tablas por triple repetición',
  insufficient: 'Tablas por material insuficiente',
  'fifty-move': 'Tablas por la regla de los 50 movimientos',
  agreed: 'Tablas por acuerdo',
}

/** Traduce el resultado al punto de vista de `me` para `session.finish`. */
export function toMatchResult(o: Outcome, me: Color): MatchResult {
  const winner = o.winner === 'draw' ? 'draw' : o.winner === me ? 'me' : 'opponent'
  if (o.reason === 'timeout') return { winner, reason: 'timeout' }
  if (o.reason === 'resign') return { winner, reason: 'resign' }
  return { winner, reason: 'normal', score: SCORE[o.reason] }
}

/** Texto en español del final, para la pantalla. */
export function describeOutcome(o: Outcome, me: Color): string {
  const won = o.winner === me
  switch (o.reason) {
    case 'checkmate': return won ? '¡Jaque mate! Has ganado.' : 'Jaque mate. Has perdido.'
    case 'resign': return won ? 'Tu rival se ha rendido. Has ganado.' : 'Te has rendido.'
    case 'timeout':
      if (o.winner === 'draw') return 'Tiempo agotado, pero sin material para dar mate: tablas.'
      return won ? 'Tu rival se ha quedado sin tiempo. Has ganado.' : 'Te has quedado sin tiempo. Has perdido.'
    default: return SCORE[o.reason] ?? 'Tablas'
  }
}

// ---- capturas y material ----
const ORDEN: PieceSymbol[] = ['p', 'n', 'b', 'r', 'q']
const INICIAL: Record<PieceSymbol, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 }
/** Valor de cada pieza (el rey no cuenta). */
export const VALOR: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

function contar(fen: string): Record<'w' | 'b', Record<PieceSymbol, number>> {
  const c = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 },
  }
  for (const ch of fen.split(' ')[0]!) {
    const t = ch.toLowerCase() as PieceSymbol
    if (t in INICIAL && /[a-z]/i.test(ch)) c[ch === ch.toUpperCase() ? 'w' : 'b'][t]++
  }
  return c
}

/**
 * Piezas que ha capturado cada color, ordenadas p, n, b, r, q, sacadas del
 * historial de jugadas (así una dama de promoción capturada cuenta como dama).
 * `fen` opcional: posición inicial si no es la estándar.
 */
export function capturedBy(sans: string[], fen?: string): { white: PieceSymbol[]; black: PieceSymbol[] } {
  const chess = fen ? new Chess(fen) : new Chess()
  const out: Record<Color, PieceSymbol[]> = { white: [], black: [] }
  for (const san of sans) {
    const lado: Color = chess.turn() === 'w' ? 'white' : 'black'
    let m
    try {
      m = chess.move(san)
    } catch {
      break
    }
    if (m.captured) out[lado].push(m.captured)
  }
  for (const l of ['white', 'black'] as const) out[l].sort((x, y) => ORDEN.indexOf(x) - ORDEN.indexOf(y))
  return out
}

/** Material de las blancas menos el de las negras, según lo que hay en el tablero. */
export function materialDiff(fen: string): number {
  const n = contar(fen)
  const total = (l: 'w' | 'b') => ORDEN.reduce((a, t) => a + n[l][t] * VALOR[t], 0)
  return total('w') - total('b')
}

/** «+N» para quien va por delante y «0» para el resto. */
const ventaja = (d: number): string => (d > 0 ? `+${d}` : '0')

/** Estadísticas de la partida desde mi perspectiva (jugadas, capturas, material). */
export function chessStats(s: ChessState, me: Color): MatchStats {
  const mias = s.sans.filter((_, i) => (i % 2 === 0) === (me === 'white')).length
  const caps = capturedBy(s.sans)
  const delta = materialDiff(s.chess.fen()) * (me === 'white' ? 1 : -1)
  return {
    rows: [
      { label: 'Jugadas', me: String(mias), opp: String(s.sans.length - mias) },
      { label: 'Capturas', me: String(caps[me].length), opp: String(caps[other(me)].length) },
      { label: 'Material', me: ventaja(delta), opp: ventaja(-delta) },
    ],
  }
}
