/**
 * Estadísticas locales de la partida de baloncesto (tiros, canastas y triples). Solo se acumulan en
 * este navegador y no viajan por la red: tras recargar empiezan de cero, y por eso las filas se
 * construyen siempre coherentes (una canasta cuenta como tiro, nunca hay más canastas que tiros).
 */
import type { MatchStats } from '../../core/contracts'
import { pct } from '../../core/match-stats'
import type { Side } from './types'

export type BcStatsTracker = {
  /** Un tiro soltado por `side`. */
  shot(side: Side): void
  /** Una canasta de `points` (2 o 3) de `side`. */
  basket(side: Side, points: 2 | 3): void
  /** Filas «Puntos», «Tiros», «Acierto» y «Triples» desde mi perspectiva. */
  rows(score: Record<Side, number>): MatchStats
}

export function createBcStats(me: Side): BcStatsTracker {
  const opp: Side = me === 'host' ? 'guest' : 'host'
  const shots: Record<Side, number> = { host: 0, guest: 0 }
  const makes: Record<Side, number> = { host: 0, guest: 0 }
  const threes: Record<Side, number> = { host: 0, guest: 0 }
  const taken = (s: Side) => Math.max(shots[s], makes[s])
  return {
    shot(side) {
      shots[side] += 1
    },
    basket(side, points) {
      makes[side] += 1
      if (points === 3) threes[side] += 1
    },
    rows(score) {
      return {
        rows: [
          { label: 'Puntos', me: String(score[me]), opp: String(score[opp]) },
          { label: 'Tiros', me: String(taken(me)), opp: String(taken(opp)) },
          { label: 'Acierto', me: pct(makes[me], taken(me)), opp: pct(makes[opp], taken(opp)) },
          { label: 'Triples', me: String(threes[me]), opp: String(threes[opp]) },
        ],
      }
    },
  }
}
