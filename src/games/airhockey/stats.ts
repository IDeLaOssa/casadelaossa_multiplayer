/**
 * Estadísticas locales de la partida de air hockey (golpes al disco y velocidad máxima). Solo se
 * acumulan en este navegador y no viajan por la red: tras recargar empiezan de cero, y por eso las
 * filas se construyen siempre coherentes (un gol cuenta como golpe, nunca hay más goles que golpes).
 */
import type { MatchStats } from '../../core/contracts'
import type { Side } from './physics'

export type AhStatsTracker = {
  /** Un golpe de un mazo de `side` al disco, que sale a `speed` u/s. */
  hit(side: Side, speed: number): void
  /** Filas «Goles», «Golpes» y «Velocidad máx.» desde mi perspectiva. */
  rows(score: Record<Side, number>): MatchStats
}

export function createAhStats(me: Side): AhStatsTracker {
  const opp: Side = me === 'host' ? 'guest' : 'host'
  const hits: Record<Side, number> = { host: 0, guest: 0 }
  const top: Record<Side, number> = { host: 0, guest: 0 }
  const fmt = (v: number) => `${Math.round(v)} u/s`
  return {
    hit(side, speed) {
      hits[side] += 1
      if (Number.isFinite(speed) && speed > top[side]) top[side] = speed
    },
    rows(score) {
      return {
        rows: [
          { label: 'Goles', me: String(score[me]), opp: String(score[opp]) },
          { label: 'Golpes', me: String(Math.max(hits[me], score[me])), opp: String(Math.max(hits[opp], score[opp])) },
          { label: 'Velocidad máx.', me: fmt(top[me]), opp: fmt(top[opp]) },
        ],
      }
    },
  }
}
