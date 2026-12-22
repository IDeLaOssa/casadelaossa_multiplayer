// Lógica pura del cuadro de eliminatorias: cabezas de serie, exenciones, ids de cruce y avance.
// Sin Firebase: las lecturas y escrituras viven aparte.

import type { CircuitId } from '../games/racing/tracks'

/** Un inscrito: ELO de carreras y momento de la inscripción (para desempatar). */
export type Entrant = { uid: string; elo: number; at: number }

/** Un cruce recién sorteado. Las cabezas de serie empiezan en 1 (la de más ELO). */
export type SlotSeed = {
  sid: string
  round: number
  index: number
  a: string | null
  b: string | null
  seedA: number | null
  seedB: number | null
  eloA: number | null
  eloB: number | null
  circuit: CircuitId
  winner: string | null
  how: 'bye' | null
}

const FINAL_CIRCUIT: CircuitId = 'alonso'
const OTHER_CIRCUITS: CircuitId[] = ['indianapolis', 'monaco', 'amorebieta', 'rovaniemi']
// Por distancia a la final.
const ROUND_NAMES = ['Final', 'Semifinal', 'Cuartos', 'Octavos', 'Dieciseisavos']

/** Plazas del cuadro: la siguiente potencia de 2 (mínimo 2). */
export function bracketSize(n: number): number {
  let size = 2
  while (size < n) size *= 2
  return size
}

export function roundsOf(size: number): number {
  return Math.log2(size)
}

export function slotId(round: number, index: number): string {
  return `r${round}-${index}`
}

/**
 * Cruce y lado a los que pasa el ganador de `sid`; null en la final.
 * Hace falta `rounds` porque el id solo no dice cuál es la final.
 */
export function nextOf(sid: string, rounds: number): { sid: string; side: 'a' | 'b' } | null {
  const [round, index] = sid.slice(1).split('-').map(Number) as [number, number]
  if (round >= rounds - 1) return null
  return { sid: slotId(round + 1, Math.floor(index / 2)), side: index % 2 === 0 ? 'a' : 'b' }
}

export function roundName(round: number, rounds: number): string {
  return ROUND_NAMES[rounds - 1 - round] ?? `Ronda ${round + 1}`
}

/**
 * Mejor cabeza de serie de cada cruce de la primera ronda, de arriba abajo (su rival es
 * `size + 1 - cabeza`). En cada paso, los cruces impares se invierten: así la 2 queda abajo
 * del todo (en 8: 1, 4, 3, 2).
 */
function topSeeds(size: number): number[] {
  let seeds = [1]
  while (seeds.length < size / 2) {
    const m = seeds.length * 2
    seeds = seeds.flatMap((s, i) => (i % 2 === 0 ? [s, m + 1 - s] : [m + 1 - s, s]))
  }
  return seeds
}

/** Hash FNV-1a de 32 bits (estable entre navegadores). */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  // Mezcla los bits altos: los bajos de FNV reparten mal al hacer módulo 4.
  return (h ^ (h >>> 16)) >>> 0
}

/** La final siempre es el GP Fernando Alonso; el resto se sortea según torneo y cruce. */
export function circuitFor(tid: string, sid: string, isFinal: boolean): CircuitId {
  if (isFinal) return FINAL_CIRCUIT
  return OTHER_CIRCUITS[hash(`${tid}/${sid}`) % OTHER_CIRCUITS.length]!
}

/** Todos los cruces de todas las rondas, con las exenciones ya avanzadas a la segunda. */
export function drawBracket(tid: string, entrants: Entrant[]): SlotSeed[] {
  if (entrants.length < 2) throw new Error('Hacen falta al menos 2 inscritos para sortear')

  const seeded = [...entrants].sort((x, y) => y.elo - x.elo || x.at - y.at || x.uid.localeCompare(y.uid))
  const size = bracketSize(seeded.length)
  const rounds = roundsOf(size)

  const bracket = Array.from({ length: rounds }, (_, round) =>
    Array.from({ length: size / 2 ** (round + 1) }, (_, index): SlotSeed => {
      const sid = slotId(round, index)
      return {
        sid, round, index, a: null, b: null, seedA: null, seedB: null, eloA: null, eloB: null,
        circuit: circuitFor(tid, sid, round === rounds - 1), winner: null, how: null,
      }
    }),
  )

  topSeeds(size).forEach((seed, i) => {
    const slot = bracket[0]![i]!
    // La mejor cabeza siempre existe: el cuadro tiene menos del doble de plazas que inscritos.
    const top = seeded[seed - 1]!
    const rivalSeed = size + 1 - seed
    const rival = seeded[rivalSeed - 1]

    Object.assign(slot, { a: top.uid, seedA: seed, eloA: top.elo })
    if (rival) {
      Object.assign(slot, { b: rival.uid, seedB: rivalSeed, eloB: rival.elo })
      return
    }

    slot.winner = top.uid
    slot.how = 'bye'
    const next = bracket[1]![Math.floor(i / 2)]!
    Object.assign(next, i % 2 === 0
      ? { a: top.uid, seedA: seed, eloA: top.elo }
      : { b: top.uid, seedB: seed, eloB: top.elo })
  })

  return bracket.flat()
}

/** Plazo vencido sin carrera: pasa el de más ELO al sortear; a igualdad, la mejor cabeza. */
export function deadlineWinner(s: {
  a: string; b: string; eloA: number; eloB: number; seedA: number; seedB: number
}): string {
  if (s.eloA !== s.eloB) return s.eloA > s.eloB ? s.a : s.b
  return s.seedA < s.seedB ? s.a : s.b
}
