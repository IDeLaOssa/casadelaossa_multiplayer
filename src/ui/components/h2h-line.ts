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

/** Línea «Historial en Carreras: 7–3». Vacía mientras carga o si falla. */
export function h2hLine(p: { me: string; opp: string; game: GameId; load?: (uid: string) => Promise<MatchDoc[]> }): HTMLElement {
  const el = h('span', { class: 'h2h-line' })
  const load = p.load ?? ((uid: string) => listMatchesOf(uid, 1000))
  Promise.resolve()
    .then(() => load(p.me))
    .then((list) => {
      el.textContent = h2hText(headToHeadIn(list, p.me, p.opp, p.game), gameName(p.game))
    })
    .catch(() => {})
  return el
}
