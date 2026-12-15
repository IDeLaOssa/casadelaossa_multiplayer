import { watchMatch } from '../../core/matches'
import type { MatchDoc, UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { REASON_TEXT, formatDelta, gameName, outcomeFor } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'

export type ResultParams = { id: string; uid: string }

export function render(container: HTMLElement, params: ResultParams): Cleanup {
  const { id, uid } = params
  let match: MatchDoc | null = null
  const users = new Map<string, UserDoc>()
  let closeFlow: (() => void) | null = null

  const title = h('h1', { class: 'result-title' }, 'Resultado')
  const sub = h('p', { class: 'lede result-sub', role: 'status', 'aria-live': 'polite' }, 'Cargando…')
  const players = h('div', { class: 'result-players' })
  const rematch = h('button', { class: 'btn btn-primary', type: 'button', hidden: true }, 'Revancha')
  const back = h('a', { class: 'btn btn-ghost', href: '#/lobby' }, 'Volver')
  const card = h('section', { class: 'result-card' }, title, sub, players, h('div', { class: 'row-actions' }, rematch, back))
  container.replaceChildren(h('main', { class: 'screen screen-result' }, card))

  const name = (u: string): string => users.get(u)?.name ?? '…'

  const paint = (): void => {
    const m = match
    if (!m) return
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const mine = m.reports?.[uid]
    const theirs = m.reports?.[oppUid]
    card.dataset.status = m.status
    card.classList.remove('is-win', 'is-loss', 'is-draw')

    const outcome = outcomeFor(m, uid)
    const reason = (mine ?? theirs)?.reason
    const reasonText = reason ? REASON_TEXT[reason] : ''
    if (m.status === 'applied' && outcome) {
      card.classList.add(`is-${outcome}`)
      title.textContent = outcome === 'win' ? '¡Has ganado!' : outcome === 'loss' ? 'Has perdido' : 'Tablas'
      sub.textContent = m.resolution
        ? `${gameName(m.game)} · resuelta por el administrador`
        : `${gameName(m.game)}${reasonText ? ` · ${reasonText}` : ''}`
    } else if (m.status === 'disputed') {
      title.textContent = 'Resultado en disputa'
      sub.textContent = 'Resultado en disputa, lo revisará el administrador.'
    } else if (m.status === 'annulled') {
      title.textContent = 'Partida anulada'
      sub.textContent = 'No cuenta para el ranking.'
    } else if (m.status === 'finished') {
      title.textContent = 'Partida terminada'
      sub.textContent = 'Aplicando el ELO…'
    } else if (mine) {
      const w = mine.winner === 'draw' ? 'Tablas' : mine.winner === uid ? 'Has ganado' : 'Has perdido'
      title.textContent = w
      sub.textContent = 'Esperando al rival…'
    } else {
      title.textContent = 'La partida sigue en juego'
      sub.replaceChildren(h('a', { class: 'link', href: routeHash('match', { id }) }, 'Volver a la partida'))
    }

    const side = (p: string): HTMLElement => {
      const u = users.get(p)
      const d = m.eloDelta?.[p]
      const after = u ? ratingOf(u, m.game).elo : null
      return h(
        'div',
        { class: `result-player${p === uid ? ' is-me' : ''}` },
        u ? avatarThumb(u, 72) : h('span', { class: 'thumb thumb-initial', style: '--s:72px' }, '?'),
        h('span', { class: 'result-name' }, name(p)),
        d === undefined
          ? h('span', { class: 'result-delta is-pending' }, '—')
          : h('span', { class: `result-delta ${d > 0 ? 'is-up' : d < 0 ? 'is-down' : ''}` }, formatDelta(d)),
        d !== undefined && after !== null ? h('span', { class: 'result-elo' }, `${after} ELO`) : null,
      )
    }
    players.replaceChildren(side(uid), h('span', { class: 'vs' }, 'vs'), side(oppUid))
    rematch.hidden = m.status === 'active' && !mine
  }

  rematch.addEventListener('click', () => {
    const m = match
    if (!m) return
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    closeFlow?.()
    closeFlow = startChallengeFlow({ me: uid, opponent: { uid: oppUid, name: name(oppUid) }, game: m.game, options: m.options })
  })

  const unMatch = watchMatch(id, (m) => {
    match = m
    paint()
  })
  const unUsers = watchUsers((list) => {
    for (const u of list) users.set(u.uid, u)
    paint()
  })
  return () => {
    unMatch()
    unUsers()
    closeFlow?.()
  }
}
