// Debajo del campo: los juegos, los últimos partidos y la clasificación.

import type { GameId } from '../../core/contracts'
import type { MatchWithId } from '../../core/matches'
import type { UserDoc } from '../../core/types'
import { GAME_CATALOG, gameName, outcomeFor } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { gameIcon, trophyIcon } from '../components/game-icon'
import { gameScene } from '../components/game-scene'
import { h } from '../dom'
import { routeHash } from '../router'
import { dayLabel, rankingRows } from './model'

/** Recorte de cada escenario para la tira de juegos. */
const VB: Partial<Record<GameId, string>> = {
  chess: '150 46 220 79',
  futsal: '150 156 220 79',
  basketball: '150 32 220 79',
  racing: '126 146 244 88',
  airhockey: '160 72 210 76',
}

export function gamesStrip(): HTMLElement {
  return h(
    'nav',
    { class: 'gm-games', 'aria-label': 'Juegos' },
    ...GAME_CATALOG.map((g) => {
      const scene = gameScene(g.id)
      scene.setAttribute('viewBox', VB[g.id] ?? '0 0 370 250')
      scene.setAttribute('preserveAspectRatio', 'xMidYMid slice')
      return h('a', { href: routeHash('juegos', { game: g.id }) }, scene, h('span', {}, g.name))
    }),
  )
}

const RECENT = 4

export function recentList(matches: MatchWithId[], users: UserDoc[], names: Map<string, string>, now: number): HTMLElement[] {
  const nameOf = (uid: string) => names.get(uid) ?? '¿?'
  const face = (uid: string) => avatarThumb(users.find((u) => u.uid === uid) ?? { name: '?', avatar: null }, 36)
  const rows = matches.slice(0, RECENT).map((m) => {
    const [a, b] = m.players
    const o = outcomeFor(m, a)
    const [w, l] = o === 'loss' ? [b, a] : [a, b]
    const delta = m.eloDelta?.[w] ?? 0
    const at = m.finishedAt?.toMillis()
    return h(
      'li',
      {},
      h('span', { class: 'gm-icon', title: gameName(m.game) }, gameIcon(m.game, 30), h('span', { class: 'sr-only' }, `${gameName(m.game)}: `)),
      face(w),
      h('span', { class: 'gm-name' }, ...(o === 'draw' ? [`${nameOf(a)} y ${nameOf(b)}: tablas`] : [h('b', {}, nameOf(w)), ` ganó a ${nameOf(l)}`])),
      o === 'draw' ? null : h('span', { class: 'gm-value' }, delta > 0 ? `+${delta}` : String(delta)),
      h('span', { class: 'gm-when' }, at === undefined ? '' : dayLabel(at, now)),
    )
  })
  if (rows.length) return [h('ol', { class: 'gm-list' }, ...rows)]
  return [h('p', { class: 'gm-empty' }, 'Nadie ha jugado esta semana. Reta a alguien o ', h('a', { href: routeHash('juegos') }, 'entrena en Jugar'), '.')]
}

/** Filas de la clasificación: si no entro, la última es la mía. */
const ROWS = 4

export function rankingList(users: UserDoc[], me: string, names: Map<string, string>): HTMLElement[] {
  const top = rankingRows(users, me, ROWS)
  const rows = (top.length > ROWS ? rankingRows(users, me, ROWS - 1) : top).map((r) => {
    const user = users.find((u) => u.uid === r.uid)!
    return h(
      'li',
      { class: r.uid === me ? 'is-me' : null },
      h('span', { class: 'gm-pos' }, `${r.pos}`),
      avatarThumb(user, 36),
      h('a', { class: 'gm-name', href: routeHash('profile', { uid: r.uid }) }, names.get(r.uid) ?? user.name),
      r.pos === 1 ? trophyIcon(24) : null,
      h('span', { class: 'gm-value' }, String(r.value)),
    )
  })
  if (rows.length) return [h('ol', { class: 'gm-list' }, ...rows)]
  return [h('p', { class: 'gm-empty' }, 'Aún no hay ELO: se calcula con 5 partidas de un juego.')]
}
