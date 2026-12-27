// Cálculos de la pantalla Grupo (sin DOM): quién va dónde, textos y horas.

import type { GameId } from '../../core/contracts'
import { globalRating } from '../../core/elo'
import type { MatchWithId } from '../../core/matches'
import type { PresenceState } from '../../core/presence'
import type { MatchDoc, UserDoc } from '../../core/types'
import { rankings } from '../../core/users'
import type { HeadToHead } from '../catalog'
import { sortFriends } from '../friends'
import { currentStreak } from '../stats'

export type TimeBand = 'day' | 'dusk' | 'night' | 'dawn'

export function timeBand(hour: number): TimeBand {
  if (hour >= 8 && hour < 18) return 'day'
  if (hour >= 18 && hour < 21) return 'dusk'
  if (hour === 7) return 'dawn'
  return 'night'
}

/** Una partida `active` más vieja que esto es una colgada. */
const STALE_MS = 3 * 3_600_000

export type Playing = { uids: string[]; game: GameId | null }

/**
 * Parejas en juego: partidas `active` en las que los dos figuran como jugando
 * (una partida colgada, con alguien ausente o de hace horas, no cuenta). Yo no salgo en pareja:
 * mi sitio es el centro.
 */
export function pairsInPlay(matches: MatchDoc[], presence: Record<string, PresenceState>, me: string, now: number = Date.now()): Playing[] {
  const used = new Set([me])
  const out: Playing[] = []
  const newest = [...matches].sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
  for (const m of newest) {
    // Sin fecha todavía es recién creada.
    if (m.createdAt && now - m.createdAt.toMillis() > STALE_MS) continue
    if (m.status !== 'active' || !m.players.every((p) => presence[p] === 'playing' && !used.has(p))) continue
    m.players.forEach((p) => used.add(p))
    out.push({ uids: [...m.players], game: m.game })
  }
  return out
}

export type Crew = { free: string[]; away: string[]; playing: Playing[] }

/** Todos menos yo: libres, ausentes y jugando (en pareja, o solos si no se encuentra la partida). */
export function crew(users: UserDoc[], presence: Record<string, PresenceState>, me: string, matches: MatchDoc[], now: number = Date.now()): Crew {
  const friends = sortFriends(users, presence, me)
  const known = new Set(friends.map((f) => f.user.uid))
  const playing = pairsInPlay(matches, presence, me, now).filter((p) => p.uids.every((id) => known.has(id)))
  const paired = new Set(playing.flatMap((p) => p.uids))
  const of = (state: PresenceState) => friends.filter((f) => f.state === state).map((f) => f.user.uid)
  for (const uid of of('playing')) if (!paired.has(uid)) playing.push({ uids: [uid], game: null })
  return { free: of('online'), away: of('offline'), playing }
}

const list = (names: string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`)

/** Cartel del campo. `train`: ofrece ir a entrenar. */
export function bannerText(p: { busy: boolean; free: string[]; playing: string[] }): { text: string; train: boolean } {
  const say = (text: string) => ({ text, train: false })
  if (p.busy) return say('Termina tu partida para poder retar')
  const n = p.free.length
  if (n > 3) return say(`${n} personas libres. Toca para retar`)
  if (n > 0) return say(`${list(p.free)} ${n === 1 ? 'está libre' : 'están libres'}. Toca para retar`)
  const m = p.playing.length
  if (m > 3) return say(`${m} personas están jugando`)
  if (m > 0) return say(`${list(p.playing)} ${m === 1 ? 'está' : 'están'} jugando`)
  return { text: 'Ahora no hay nadie más. Entrena mientras llega alguien', train: true }
}

export function duelText(r: Pick<HeadToHead, 'wins' | 'losses' | 'draws'> | undefined): string {
  if (!r || r.wins + r.losses + r.draws === 0) return 'Aún no habéis jugado'
  const draws = r.draws ? ` (${r.draws} en tablas)` : ''
  if (r.wins > r.losses) return `Le ganas ${r.wins} a ${r.losses}${draws}`
  if (r.wins < r.losses) return `Te gana ${r.losses} a ${r.wins}${draws}`
  return `Vais igualados a ${r.wins}${draws}`
}

/** Su juego con más ELO, entre los que ha jugado. */
export function bestGame(ratings: UserDoc['ratings']): { id: GameId; elo: number } | null {
  let best: { id: GameId; elo: number } | null = null
  for (const [id, r] of Object.entries(ratings ?? {})) {
    if (!r || r.games === 0 || (best && r.elo <= best.elo)) continue
    best = { id: id as GameId, elo: r.elo }
  }
  return best
}

/** N.º 1 del global, o null si nadie tiene ELO aún. */
export function captainOf(users: UserDoc[]): string | null {
  const first = rankings(users, 'global')[0]
  return first && first.value !== null ? first.user.uid : null
}

/** Rachas de 3 o más victorias en las partidas dadas (las de los últimos 7 días). */
export function weekStreaks(matches: MatchWithId[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const uid of new Set(matches.flatMap((m) => m.players))) {
    const n = currentStreak(matches, uid)
    if (n >= 3) out.set(uid, n)
  }
  return out
}

export type RankLine = { pos: number; uid: string; value: number }

/** Las primeras posiciones del global y mi fila si me quedo fuera. */
export function rankingRows(users: UserDoc[], me: string, top: number): RankLine[] {
  const all = users
    .map((u) => ({ uid: u.uid, name: u.name, value: globalRating(u.ratings ?? {}) }))
    .filter((r): r is { uid: string; name: string; value: number } => r.value !== null)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
    .map((r, i) => ({ pos: i + 1, uid: r.uid, value: r.value }))
  return all.filter((r) => r.pos <= top || r.uid === me)
}

const weekday = new Intl.DateTimeFormat('es-ES', { weekday: 'short' })

export function dayLabel(ms: number, now: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const ago = Math.round((day(now) - day(ms)) / 86_400_000)
  if (ago <= 0) return 'hoy'
  return ago === 1 ? 'ayer' : weekday.format(ms).replace('.', '')
}
