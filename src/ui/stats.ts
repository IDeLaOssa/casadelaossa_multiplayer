import type { GameId } from '../core/contracts'
import type { MatchWithId } from '../core/matches'
import type { UserDoc } from '../core/types'
import { gameName, outcomeFor } from './catalog'

/** Fecha de cierre en ms; null si la partida no tiene finishedAt. */
function finishedMs(m: MatchWithId): number | null {
  return m.finishedAt?.toMillis() ?? null
}

/** Partidas aplicadas con fecha, de la más reciente a la más antigua. */
function appliedNewestFirst(matches: MatchWithId[]): MatchWithId[] {
  return matches
    .filter((m) => m.status === 'applied' && finishedMs(m) !== null)
    .sort((a, b) => finishedMs(b)! - finishedMs(a)!)
}

/** Victorias consecutivas más recientes de `uid`; tablas o derrota cortan. */
export function currentStreak(matches: MatchWithId[], uid: string): number {
  let n = 0
  for (const m of appliedNewestFirst(matches)) {
    if (!m.players.includes(uid)) continue
    if (outcomeFor(m, uid) !== 'win') break
    n++
  }
  return n
}

/** Suma del cambio de ELO de `uid` en `game` desde `sinceMs`; null si no hay partidas. */
export function trend(matches: MatchWithId[], uid: string, game: GameId, sinceMs: number): number | null {
  let sum = 0
  let found = false
  for (const m of appliedNewestFirst(matches)) {
    if (m.game !== game || finishedMs(m)! < sinceMs) continue
    const d = m.eloDelta?.[uid]
    if (d === undefined) continue
    sum += d
    found = true
  }
  return found ? sum : null
}

/** Serie de ELO de la más antigua a la actual, reconstruida restando cada cambio. */
export function eloSeries(matches: MatchWithId[], uid: string, game: GameId, current: number): number[] {
  const deltas = appliedNewestFirst(matches)
    .filter((m) => m.game === game && m.players.includes(uid) && m.eloDelta?.[uid] !== undefined)
    .map((m) => m.eloDelta![uid])
  const series = [current]
  let elo = current
  for (const d of deltas) {
    elo -= d
    series.unshift(elo)
  }
  return series
}

const UNKNOWN = '¿?'

/** Rótulo del estadio: últimos resultados y rachas de 3 o más, en mayúsculas. */
export function tickerItems(matches: MatchWithId[], names: Map<string, string>): string[] {
  const nameOf = (uid: string) => names.get(uid) ?? UNKNOWN
  const sorted = appliedNewestFirst(matches)
  const items: string[] = []
  for (const m of sorted) {
    if (items.length >= 10) break
    if (!m.eloDelta) continue
    const [p0, p1] = m.players
    const o = outcomeFor(m, p0)
    if (o === 'draw') {
      items.push(`TABLAS ENTRE ${nameOf(p0)} Y ${nameOf(p1)} · ${gameName(m.game)}`)
    } else if (o) {
      const [w, l] = o === 'win' ? [p0, p1] : [p1, p0]
      const d = m.eloDelta[w] ?? 0
      items.push(`${nameOf(w)} GANA A ${nameOf(l)} · ${gameName(m.game)} · ${d > 0 ? `+${d}` : d}`)
    }
  }
  const uids = new Set<string>()
  for (const m of sorted) m.players.forEach((p) => uids.add(p))
  for (const uid of uids) {
    const s = currentStreak(matches, uid)
    if (s >= 3) items.push(`${nameOf(uid)}, RACHA DE ${s} VICTORIAS`)
  }
  return items.map((s) => s.toUpperCase())
}

/** Récord total de `user` sumando todos sus juegos. */
export function totalRecord(user: UserDoc): { wins: number; draws: number; losses: number } {
  const out = { wins: 0, draws: 0, losses: 0 }
  for (const r of Object.values(user.ratings ?? {})) {
    if (!r) continue
    out.wins += r.wins
    out.draws += r.draws
    out.losses += r.losses
  }
  return out
}

/** Índice circular: siempre en [0, n). */
export function wrapIndex(i: number, n: number): number {
  return ((i % n) + n) % n
}
