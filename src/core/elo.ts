import type { GameId } from './contracts'
import type { Rating } from './types'

export const DEFAULT_RATING: Rating = { elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 }

export function expectedScore(own: number, rival: number): number {
  return 1 / (1 + 10 ** ((rival - own) / 400))
}

export function kFactor(gamesPlayed: number): 40 | 32 {
  return gamesPlayed < 10 ? 40 : 32
}

export function eloDelta(own: Rating, rival: Rating, score: 0 | 0.5 | 1): number {
  const raw = Math.round(kFactor(own.games) * (score - expectedScore(own.elo, rival.elo)))
  if (score === 1) return Math.max(1, raw)
  if (score === 0) return Math.min(-1, raw)
  return raw
}

function next(r: Rating, delta: number, score: 0 | 0.5 | 1): Rating {
  return {
    elo: r.elo + delta,
    games: r.games + 1,
    wins: r.wins + (score === 1 ? 1 : 0),
    losses: r.losses + (score === 0 ? 1 : 0),
    draws: r.draws + (score === 0.5 ? 1 : 0),
  }
}

export function applyResult(a: Rating, b: Rating, scoreA: 0 | 0.5 | 1): [Rating, Rating] {
  const scoreB = (1 - scoreA) as 0 | 0.5 | 1
  return [next(a, eloDelta(a, b, scoreA), scoreA), next(b, eloDelta(b, a, scoreB), scoreB)]
}

export function globalRating(ratings: Partial<Record<GameId, Rating>>): number | null {
  const rated = Object.values(ratings).filter((r): r is Rating => !!r && r.games >= 5)
  if (rated.length === 0) return null
  return Math.round(rated.reduce((s, r) => s + r.elo, 0) / rated.length)
}
