/**
 * Jugada preparada (lógica pura): la que se deja elegida durante el turno del rival y se juega
 * sola si al llegar su jugada es legal. Nunca sale de este cliente antes de mi turno.
 */
import { Chess, type Color as PieceColor, type Square } from 'chess.js'

export type Premove = { from: Square; to: Square }
/** `origin`: pieza elegida a la espera del destino. Nunca hay origen y preparada a la vez. */
export type PremoveState = { origin: Square | null; premove: Premove | null }

export const NO_PREMOVE: PremoveState = { origin: null, premove: null }

const FILES = 'abcdefgh'
const square = (file: number, rank: number) => `${FILES[file]}${rank + 1}` as Square

/**
 * Casillas a las que mi pieza de `from` podría llegar por su forma de moverse, sin mirar
 * bloqueos ni ocupantes: la jugada del rival puede cambiar ambos (p. ej. una recaptura).
 */
export function premoveTargets(chess: Chess, from: Square, color: PieceColor): Square[] {
  const piece = chess.get(from)
  if (!piece || piece.color !== color) return []
  const x0 = FILES.indexOf(from[0]!)
  const y0 = Number(from[1]) - 1
  const fwd = color === 'w' ? 1 : -1
  const home = color === 'w' ? 0 : 7
  const rookAt = (file: number) => {
    const r = chess.get(square(file, home))
    return r?.type === 'r' && r.color === color
  }
  const reaches = (x: number, y: number): boolean => {
    const dx = x - x0
    const dy = y - y0
    const ax = Math.abs(dx)
    const ay = Math.abs(dy)
    switch (piece.type) {
      case 'n': return ax * ay === 2
      case 'b': return ax === ay
      case 'r': return dx === 0 || dy === 0
      case 'q': return ax === ay || dx === 0 || dy === 0
      case 'k': {
        if (ax <= 1 && ay <= 1) return true
        // enroque: rey en su sitio y torre propia en la esquina de ese lado
        return x0 === 4 && y0 === home && dy === 0 && ax === 2 && rookAt(dx > 0 ? 7 : 0)
      }
      case 'p':
        if (dy === fwd) return ax <= 1
        return dx === 0 && dy === 2 * fwd && y0 === home + fwd
    }
  }
  const out: Square[] = []
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) if ((x !== x0 || y !== y0) && reaches(x, y)) out.push(square(x, y))
  return out
}

/** Toque en una casilla durante el turno del rival. */
export function tapPremove(s: PremoveState, sq: Square, chess: Chess, color: PieceColor): PremoveState {
  // El destino manda sobre cambiar de pieza: así se puede preparar una recaptura.
  if (s.origin && s.origin !== sq && premoveTargets(chess, s.origin, color).includes(sq)) {
    return { origin: null, premove: { from: s.origin, to: sq } }
  }
  if (sq === s.origin || sq === s.premove?.from) return NO_PREMOVE
  return chess.get(sq)?.color === color ? { origin: sq, premove: null } : NO_PREMOVE
}

/** Empezar a arrastrar una pieza propia: sustituye a la preparada que hubiera. */
export const dragPremove = (from: Square): PremoveState => ({ origin: from, premove: null })

/** Soltar la pieza arrastrada (`to` null = fuera del tablero). */
export function dropPremove(s: PremoveState, from: Square, to: Square | null, chess: Chess, color: PieceColor): PremoveState {
  if (to === from) return s
  if (to && premoveTargets(chess, from, color).includes(to)) return { origin: null, premove: { from, to } }
  return NO_PREMOVE
}

/** SAN de la preparada si ahora es legal (coronando en dama); si no, null. No mueve nada. */
export function resolvePremove(chess: Chess, p: Premove): string | null {
  const moves = chess.moves({ square: p.from, verbose: true }).filter((m) => m.to === p.to)
  return (moves.find((m) => m.promotion === 'q') ?? moves[0])?.san ?? null
}
