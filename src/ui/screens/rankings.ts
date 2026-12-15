import type { GameId } from '../../core/contracts'
import type { Rating, UserDoc } from '../../core/types'
import { rankings, watchUsers } from '../../core/users'
import { GAME_CATALOG } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'

export type RankingsParams = { game?: string; uid: string }

/** Suma de partidas y V/E/D de todos los juegos (para la pestaña Global). */
function totals(u: UserDoc): Rating {
  const t = { elo: 0, games: 0, wins: 0, draws: 0, losses: 0 }
  for (const r of Object.values(u.ratings ?? {})) {
    if (!r) continue
    t.games += r.games
    t.wins += r.wins
    t.draws += r.draws
    t.losses += r.losses
  }
  return t
}

export function render(container: HTMLElement, params: RankingsParams): Cleanup {
  const tab: GameId | 'global' = GAME_CATALOG.some((g) => g.id === params.game) ? (params.game as GameId) : 'global'
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Rankings' })
  const add = (key: GameId | 'global', label: string): void => {
    const href = key === 'global' ? routeHash('rankings') : routeHash('rankings', { game: key })
    tabs.append(h('a', { class: `tab${key === tab ? ' is-active' : ''}`, href, 'aria-current': key === tab ? 'page' : null }, label))
  }
  add('global', 'Global')
  for (const g of GAME_CATALOG) add(g.id, g.name)

  const body = h('tbody', {}, h('tr', {}, h('td', { colspan: 6, class: 'loading' }, 'Cargando…')))
  const table = h(
    'table',
    { class: 'rank-table' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { scope: 'col', class: 'num' }, '#'),
        h('th', { scope: 'col' }, 'Jugador'),
        h('th', { scope: 'col', class: 'num' }, 'ELO'),
        h('th', { scope: 'col', class: 'num' }, 'Partidas'),
        h('th', { scope: 'col', class: 'num', title: 'Victorias / Empates / Derrotas' }, 'V/E/D'),
      ),
    ),
    body,
  )
  const note =
    tab === 'global'
      ? h('p', { class: 'fine' }, 'El global es la media de los juegos con al menos 5 partidas.')
      : null

  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-rankings' },
      h('div', { class: 'screen-head' }, h('h1', {}, 'Rankings')),
      tabs,
      h('div', { class: 'table-wrap' }, table),
      note,
    ),
  )

  const unUsers = watchUsers((users) => {
    const rows = rankings(users, tab)
    let pos = 0
    body.replaceChildren(
      ...rows.map((r) => {
        const rating = tab === 'global' ? totals(r.user) : r.rating
        const ranked = r.value !== null
        if (ranked) pos++
        return h(
          'tr',
          { class: r.user.uid === params.uid ? 'is-me' : '' },
          h('td', { class: 'num pos' }, ranked ? String(pos) : '—'),
          h(
            'td',
            {},
            h('a', { class: 'rank-user', href: routeHash('profile', { uid: r.user.uid }) }, avatarThumb(r.user, 32), h('span', {}, r.user.name)),
          ),
          h('td', { class: 'num elo' }, ranked ? String(r.value) : tab === 'global' ? 'Sin clasificar' : 'Sin partidas'),
          h('td', { class: 'num' }, String(rating?.games ?? 0)),
          h('td', { class: 'num wdl' }, rating ? `${rating.wins}/${rating.draws}/${rating.losses}` : '0/0/0'),
        )
      }),
    )
    if (rows.length === 0) body.replaceChildren(h('tr', {}, h('td', { colspan: 5 }, 'Nadie todavía.')))
  })
  return unUsers
}
