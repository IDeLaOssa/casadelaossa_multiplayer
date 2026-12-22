// Utilidades de presentación del torneo, compartidas por la tarjeta del menú,
// la pantalla del cuadro y la de resultado.

import type { MatchDoc, SlotHow } from '../core/types'
import { trackById, type CircuitId } from '../games/racing/tracks'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

/** «quedan 2 días», «queda 1 día», «quedan 5 h» o «plazo vencido». */
export function deadlineText(deadlineMs: number, now: number = Date.now()): string {
  const left = deadlineMs - now
  if (left <= 0) return 'plazo vencido'
  if (left >= DAY_MS) {
    // Con 1 h de margen de reloj, la misma que admiten las reglas: una ronda de 3 días
    // recién empezada dice 3, no 2.
    const days = Math.floor((left + HOUR_MS) / DAY_MS)
    return days === 1 ? 'queda 1 día' : `quedan ${days} días`
  }
  return `quedan ${Math.ceil(left / HOUR_MS)} h`
}

export const HOW_TEXT: Record<SlotHow, string> = {
  race: 'carrera',
  deadline: 'por plazo',
  admin: 'decidido por el admin',
  bye: 'exento',
}

export function circuitName(id: CircuitId): string {
  try {
    return trackById(id).name
  } catch {
    return id
  }
}

/** Ganador de una partida terminada (uid o 'draw'); null si aún no ha terminado o está en disputa. */
export function matchWinner(m: MatchDoc): string | null {
  if (m.status !== 'finished' && m.status !== 'applied') return null
  return m.resolution ?? m.reports?.[m.players[0]]?.winner ?? null
}

/** La partida anotada no decide el cruce: empate o anulada (se puede volver a retar o pasar por plazo). */
export function isReplayable(m: MatchDoc): boolean {
  return m.status === 'annulled' || matchWinner(m) === 'draw'
}

/**
 * Abandono pendiente: partida activa cuyo único reporte es un abandono
 * reclamado por uno de los dos. Devuelve el uid del que tiene que confirmarlo.
 */
export function abandonPendingBy(m: MatchDoc): string | null {
  if (m.status !== 'active') return null
  const keys = Object.keys(m.reports ?? {})
  if (keys.length !== 1) return null
  const claimer = keys[0]!
  if (!m.players.includes(claimer) || m.reports[claimer]?.reason !== 'abandon') return null
  return m.players[0] === claimer ? m.players[1] : m.players[0]
}
