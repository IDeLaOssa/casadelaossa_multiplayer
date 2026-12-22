import type { GameId } from '../core/contracts'
import type { MatchDoc, Report } from '../core/types'

export type CatalogGame = { id: GameId; name: string; blurb: string; color: string }

/** Los 5 juegos de la web, en el orden en que se muestran. */
export const GAME_CATALOG: readonly CatalogGame[] = [
  { id: 'chess', name: 'Ajedrez', blurb: 'De bala 1+1 a rápida 10+5', color: '#7a9a7e' },
  { id: 'futsal', name: 'Fútbol sala', blurb: 'Uno contra uno con portero', color: '#3fae5a' },
  { id: 'basketball', name: 'Baloncesto', blurb: 'Media pista, a 21', color: '#f28c28' },
  { id: 'racing', name: 'Carreras', blurb: 'Tres vueltas, con derrapes', color: '#e63946' },
  { id: 'airhockey', name: 'Air hockey', blurb: 'El primero a 7 goles', color: '#2bb5c9' },
]

export function gameName(id: GameId): string {
  return GAME_CATALOG.find((g) => g.id === id)?.name ?? id
}

/** Mensaje en español para los errores de aceptar/enviar un reto. */
export function challengeErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg === 'challenge-expired') return 'El reto ha caducado.'
  if (msg === 'opponent-busy') return 'Uno de los dos ya está en una partida.'
  if (msg === 'challenger-offline') return 'Tu rival se ha desconectado.'
  if (msg === 'challenge-cancelled') return 'El rival ha retirado el reto.'
  if (msg === 'challenge-accepted') return 'Este reto ya se aceptó.'
  if (msg === 'challenge-declined') return 'Este reto ya se rechazó.'
  if (msg === 'challenge-not-found') return 'El reto ya no existe.'
  if (msg === 'tournament-slot-closed') return 'Ese cruce ya no admite retos.'
  if ((err as { code?: string })?.code === 'permission-denied') return 'No se ha podido: permiso denegado.'
  return 'No se ha podido completar. Vuelve a intentarlo.'
}

export const REASON_TEXT: Record<Report['reason'], string> = {
  normal: '',
  abandon: 'por abandono',
  resign: 'por rendición',
  timeout: 'por tiempo',
}

export type Outcome = 'win' | 'loss' | 'draw'

/**
 * Resultado de una partida aplicada para `uid`: la decisión del admin
 * (`resolution`) si la resolvió él; si no, los reportes coincidentes. Solo
 * como último recurso (datos antiguos), el signo del cambio de ELO.
 */
export function outcomeFor(m: MatchDoc, uid: string): Outcome | null {
  if (m.status !== 'applied') return null
  if (m.resolution) return m.resolution === 'draw' ? 'draw' : m.resolution === uid ? 'win' : 'loss'
  const [p0, p1] = m.players
  const r0 = m.reports?.[p0]
  const r1 = m.reports?.[p1]
  if (r0 && r1 && r0.winner === r1.winner) {
    return r0.winner === 'draw' ? 'draw' : r0.winner === uid ? 'win' : 'loss'
  }
  const d = m.eloDelta?.[uid] ?? 0
  const rival = m.eloDelta?.[p0 === uid ? p1 : p0] ?? 0
  if (d > 0 && rival < 0) return 'win'
  if (d < 0 && rival > 0) return 'loss'
  return 'draw'
}

export type HeadToHead = { rival: string; wins: number; draws: number; losses: number }

/** Cara a cara de `uid` contra cada rival, contando solo partidas aplicadas. */
export function headToHead(matches: MatchDoc[], uid: string): Map<string, HeadToHead> {
  const out = new Map<string, HeadToHead>()
  for (const m of matches) {
    const o = outcomeFor(m, uid)
    if (!o || !m.players.includes(uid)) continue
    const rival = m.players[0] === uid ? m.players[1] : m.players[0]
    const row = out.get(rival) ?? { rival, wins: 0, draws: 0, losses: 0 }
    if (o === 'win') row.wins++
    else if (o === 'loss') row.losses++
    else row.draws++
    out.set(rival, row)
  }
  return out
}

/** Cara a cara de `uid` contra `rival` solo en `game` (partidas aplicadas). */
export function headToHeadIn(matches: MatchDoc[], uid: string, rival: string, game: GameId): { wins: number; draws: number; losses: number } {
  const r = headToHead(
    matches.filter((m) => m.game === game),
    uid,
  ).get(rival)
  return { wins: r?.wins ?? 0, draws: r?.draws ?? 0, losses: r?.losses ?? 0 }
}

export function formatDelta(d: number): string {
  return d > 0 ? `+${d}` : d < 0 ? `−${Math.abs(d)}` : '±0'
}
