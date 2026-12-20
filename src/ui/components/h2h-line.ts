import type { GameId } from '../../core/contracts'
import { listMatchesOf } from '../../core/matches'
import type { MatchDoc } from '../../core/types'
import { gameName, headToHeadIn } from '../catalog'
import { h } from '../dom'

type Record3 = { wins: number; draws: number; losses: number }

export function h2hText(r: Record3, name: string): string {
  if (r.wins + r.draws + r.losses === 0) return `Primera vez en ${name}`
  const draws = r.draws === 0 ? '' : r.draws === 1 ? ' (1 empate)' : ` (${r.draws} empates)`
  return `Historial en ${name}: ${r.wins}–${r.losses}${draws}`
}

const CACHE_TTL_MS = 60_000
const cache = new Map<string, { at: number; list: Promise<MatchDoc[]> }>()

/** Historial de `uid` compartido durante 60 s: una sola lectura para el reto y el VS. Un rechazo no se guarda. */
export function loadMatchesCached(uid: string, now: () => number = Date.now): Promise<MatchDoc[]> {
  const hit = cache.get(uid)
  if (hit && now() - hit.at < CACHE_TTL_MS) return hit.list
  const list = Promise.resolve().then(() => listMatchesOf(uid, 1000))
  const entry = { at: now(), list }
  cache.set(uid, entry)
  list.catch(() => {
    if (cache.get(uid) === entry) cache.delete(uid)
  })
  return list
}

export function clearH2hCache(): void {
  cache.clear()
}

/** Línea «Historial en Carreras: 7–3». Vacía mientras carga o si falla. */
export function h2hLine(p: { me: string; opp: string; game: GameId; load?: (uid: string) => Promise<MatchDoc[]> }): HTMLElement {
  const el = h('span', { class: 'h2h-line' })
  const load = p.load ?? loadMatchesCached
  Promise.resolve()
    .then(() => load(p.me))
    .then((list) => {
      el.textContent = h2hText(headToHeadIn(list, p.me, p.opp, p.game), gameName(p.game))
    })
    .catch((err) => console.error('cara a cara: no se pudo leer el historial', err))
  return el
}
