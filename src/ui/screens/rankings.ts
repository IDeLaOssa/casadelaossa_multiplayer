import type { GameId } from '../../core/contracts'
import { watchRecentMatches, type MatchWithId } from '../../core/matches'
import type { Rating, UserDoc } from '../../core/types'
import { rankings, watchUsers, type RankingRow } from '../../core/users'
import { GAME_CATALOG, gameName } from '../catalog'
import { watchChampion, withTrophy } from '../champion'
import { avatarThumb } from '../components/avatar-thumb'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'
import { trend } from '../stats'

export type RankingsParams = { game?: string; uid: string }

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Suma de partidas de todos los juegos (para la pestaña Global). */
function totalGames(u: UserDoc): number {
  let n = 0
  for (const r of Object.values(u.ratings ?? {}) as (Rating | undefined)[]) n += r?.games ?? 0
  return n
}

const CROWN = `<svg class="crown" width="40" height="30" viewBox="0 0 40 30" aria-hidden="true"><path d="M3 27 L6 8 L14 17 L20 3 L26 17 L34 8 L37 27 Z" fill="#ffd23f" stroke="#0a1f12" stroke-width="2" stroke-linejoin="round"/></svg>`

/** Pantalla Clasificación: pestañas por juego, podio del top 3 y tabla del resto con tendencia de 7 días. */
export function render(container: HTMLElement, params: RankingsParams): Cleanup {
  const tab: GameId | 'global' = GAME_CATALOG.some((g) => g.id === params.game) ? (params.game as GameId) : 'global'
  const perGame = tab !== 'global'
  const label = tab === 'global' ? 'Global' : gameName(tab)

  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Clasificación' })
  const add = (key: GameId | 'global', text: string): void => {
    const href = key === 'global' ? routeHash('rankings') : routeHash('rankings', { game: key })
    tabs.append(h('a', { class: `tab${key === tab ? ' is-active' : ''}`, href, 'aria-current': key === tab ? 'page' : null }, text))
  }
  add('global', 'Global')
  for (const g of GAME_CATALOG) add(g.id, g.name)

  const podium = h('div', { class: 'rk-podium' })
  const empty = h('p', { class: 'rk-empty' })
  empty.hidden = true
  const body = h('tbody')
  const head = h(
    'tr',
    {},
    h('th', { scope: 'col', class: 'num' }, '#'),
    h('th', { scope: 'col' }, 'Jugador'),
    h('th', { scope: 'col', class: 'num' }, 'ELO'),
    h('th', { scope: 'col', class: 'num' }, 'Partidas'),
    perGame ? h('th', { scope: 'col', class: 'num', title: 'Cambio de ELO en los últimos 7 días' }, '7 días') : null,
  )
  const table = h('table', { class: 'rank-table' }, h('thead', {}, head), body)
  const tableBox = h('div', { class: 'rk-table table-wrap' }, table)
  const note = tab === 'global' ? h('p', { class: 'fine' }, 'El global es la media de los juegos con al menos 5 partidas.') : null

  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-rankings' },
      h('div', { class: 'screen-head' }, h('h1', {}, 'Clasificación')),
      tabs,
      h(
        'div',
        { class: 'rk-layout' },
        h('section', { class: 'rk-panel', 'aria-label': `Podio · ${label}` }, h('div', { class: 'rk-kicker' }, `PODIO · ${label.toUpperCase()}`), podium, empty),
        tableBox,
      ),
      note,
    ),
  )

  let users: UserDoc[] | null = null
  let matches: MatchWithId[] = []
  // Las animaciones de entrada solo corren en el primer pintado con datos:
  // los repintados posteriores crean nodos sin la clase y no las reinician.
  let animate = true
  let champion: string | null = null

  const pod = (r: RankingRow, pos: number, delay: number): HTMLElement => {
    const anim = animate ? ' is-anim' : ''
    return h(
      'a',
      { class: `pod pos-${pos}${anim}`, href: routeHash('profile', { uid: r.user.uid }), style: `--d:${delay}s` },
      pos === 1 ? crownEl() : null,
      h('span', { class: 'pod-pic' }, avatarThumb(r.user, 72)),
      h('span', { class: 'pod-name' }, withTrophy(r.user.name, r.user.uid, champion)),
      h('span', { class: 'pod-elo' }, String(r.value)),
      h('span', { class: 'pod-bar' }, String(pos)),
    )
  }

  const setTrend = (cell: HTMLElement, uid: string): void => {
    const t = perGame ? trend(matches, uid, tab as GameId, Date.now() - WEEK_MS) : null
    if (t === null || t === 0) {
      cell.className = 'num trend'
      cell.textContent = '—'
    } else {
      cell.className = `num trend ${t > 0 ? 'up' : 'down'}`
      cell.textContent = `${t > 0 ? '▲' : '▼'} ${Math.abs(t)}`
    }
  }

  // Celdas de tendencia vigentes, para actualizarlas en sitio cuando llegan partidas.
  const trendCells = new Map<string, HTMLElement>()

  /** Repinta podio y tabla; solo se llama cuando cambian los usuarios. */
  const paint = (): void => {
    if (!users) return
    const ranked = rankings(users, tab).filter((r) => r.value !== null)
    const top = ranked.slice(0, 3)
    // Orden visual 2.º, 1.º, 3.º; con menos de 3 solo salen las columnas que hay.
    const visual = [1, 0, 2].filter((i) => top[i]).map((i) => ({ r: top[i], pos: i + 1 }))
    podium.replaceChildren(...visual.map(({ r, pos }, j) => pod(r, pos, j * 0.15)))
    podium.hidden = ranked.length === 0
    tableBox.hidden = ranked.length <= 3
    empty.hidden = ranked.length > 0
    empty.textContent = perGame ? `Todavía nadie ha jugado a ${label}` : 'Todavía no hay nadie en la clasificación global'

    trendCells.clear()
    body.replaceChildren(
      ...ranked.slice(3).map((r, i) => {
        const games = perGame ? (r.rating?.games ?? 0) : totalGames(r.user)
        let cell: HTMLElement | null = null
        if (perGame) {
          cell = h('td', { class: 'num trend' })
          setTrend(cell, r.user.uid)
          trendCells.set(r.user.uid, cell)
        }
        return h(
          'tr',
          { class: `${r.user.uid === params.uid ? 'is-me' : ''}${animate ? ' is-anim' : ''}`.trim(), style: `--d:${i * 0.05}s` },
          h('td', { class: 'num pos' }, String(i + 4)),
          h('td', {}, h('a', { class: 'rank-user', href: routeHash('profile', { uid: r.user.uid }) }, avatarThumb(r.user, 32), h('span', {}, withTrophy(r.user.name, r.user.uid, champion)))),
          h('td', { class: 'num elo' }, String(r.value)),
          h('td', { class: 'num games' }, String(games)),
          cell,
        )
      }),
    )
    if (ranked.length > 0) animate = false
  }

  const unChampion = watchChampion((c) => {
    champion = c
    paint()
  })
  const unUsers = watchUsers((list) => {
    users = list
    paint()
  })
  const unMatches = perGame
    ? watchRecentMatches(Date.now() - WEEK_MS, (list) => {
        matches = list
        for (const [uid, cell] of trendCells) setTrend(cell, uid)
      })
    : () => {}

  return () => {
    unChampion()
    unUsers()
    unMatches()
  }
}

function crownEl(): HTMLElement {
  const wrap = h('span', { class: 'pod-crown' })
  wrap.innerHTML = CROWN
  return wrap
}
