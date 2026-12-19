/**
 * Estadísticas locales de la partida de fútbol sala (tiros y posesión). Solo se acumulan en este
 * navegador y no viajan por la red: tras recargar empiezan de cero, y por eso las filas se
 * construyen siempre coherentes (un gol cuenta como tiro; la posesión se reparte sobre lo medido).
 */
import type { MatchStats } from '../../core/contracts'
import { pct } from '../../core/match-stats'
import type { Side } from './types'

export type FsStatsTracker = {
  /** Un chute de `side`. */
  shot(side: Side): void
  /** `ms` de partida con el balón controlado por `owner` (null = suelto, no cuenta). */
  hold(owner: Side | null, ms: number): void
  /** Filas «Goles», «Tiros» y «Posesión» desde mi perspectiva. */
  rows(score: Record<Side, number>): MatchStats
}

export function createFsStats(me: Side): FsStatsTracker {
  const opp: Side = me === 'host' ? 'guest' : 'host'
  const shots: Record<Side, number> = { host: 0, guest: 0 }
  const held: Record<Side, number> = { host: 0, guest: 0 }
  return {
    shot(side) {
      shots[side] += 1
    },
    hold(owner, ms) {
      if (owner && ms > 0) held[owner] += ms
    },
    rows(score) {
      // Un gol es siempre un tiro (si el chute se perdió por una recarga o por la red).
      const myShots = Math.max(shots[me], score[me])
      const oppShots = Math.max(shots[opp], score[opp])
      const total = held[me] + held[opp]
      const myPct = Math.round((held[me] / (total || 1)) * 100)
      return {
        rows: [
          { label: 'Goles', me: String(score[me]), opp: String(score[opp]) },
          { label: 'Tiros', me: String(myShots), opp: String(oppShots) },
          total > 0
            ? { label: 'Posesión', me: `${myPct} %`, opp: `${100 - myPct} %` }
            : { label: 'Posesión', me: pct(0, 0), opp: pct(0, 0) },
        ],
      }
    },
  }
}
