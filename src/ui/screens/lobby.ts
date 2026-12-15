import { globalRating } from '../../core/elo'
import { watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { GAME_CATALOG } from '../catalog'
import { STATE_LABEL, avatarThumb, statusDot } from '../components/avatar-thumb'
import { gameIcon } from '../components/game-icon'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { h, type Cleanup } from '../dom'
import { sortFriends } from '../friends'
import { routeHash } from '../router'

export type LobbyParams = { uid: string }

export function render(container: HTMLElement, params: LobbyParams): Cleanup {
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let loaded = false
  let closeFlow: (() => void) | null = null
  /** Con una partida a medias no se puede retar (la aceptación fallaría por ocupado). */
  let busy = false

  const hello = h('h1', {}, 'Lobby')
  const friendsList = h('ul', { class: 'friends', 'aria-label': 'Amigos' })
  const friendsCount = h('span', { class: 'panel-count' })

  const gamesGrid = h('ul', { class: 'games-grid' })
  for (const g of GAME_CATALOG) {
    const playable = !!getGame(g.id)
    gamesGrid.append(
      h(
        'li',
        { class: `game-card${playable ? '' : ' is-soon'}`, style: `--c:${g.color}` },
        h('div', { class: 'game-card-art' }, gameIcon(g.id)),
        h(
          'div',
          { class: 'game-card-body' },
          h('h3', {}, g.name),
          h('p', {}, g.blurb),
          playable
            ? h('a', { class: 'tag tag-ok', href: routeHash('rankings', { game: g.id }) }, 'Ver ranking')
            : h('span', { class: 'tag' }, 'Próximamente'),
        ),
      ),
    )
  }

  const renderFriends = (): void => {
    const me = users.find((u) => u.uid === params.uid)
    if (me) hello.textContent = `Hola, ${me.name.split(' ')[0]}`
    if (!loaded) {
      friendsList.replaceChildren(h('li', { class: 'friends-empty' }, 'Cargando amigos…'))
      return
    }
    const friends = sortFriends(users, presence, params.uid)
    const online = friends.filter((f) => f.state === 'online').length
    friendsCount.textContent = `${online} libre${online === 1 ? '' : 's'}`
    if (friends.length === 0) {
      friendsList.replaceChildren(h('li', { class: 'friends-empty' }, 'Aún no ha entrado nadie más.'))
      return
    }
    friendsList.replaceChildren(
      ...friends.map(({ user, state }) => {
        const elo = globalRating(user.ratings ?? {})
        const retar =
          state === 'online' && !busy
            ? h('button', { class: 'btn btn-primary btn-small', type: 'button', 'aria-label': `Retar a ${user.name}` }, 'Retar')
            : null
        retar?.addEventListener('click', () => {
          closeFlow?.()
          closeFlow = startChallengeFlow({ me: params.uid, opponent: user })
        })
        return h(
          'li',
          { class: `friend is-${state}` },
          h('span', { class: 'friend-pic' }, avatarThumb(user, 44), statusDot(state)),
          h(
            'div',
            { class: 'friend-main' },
            h('a', { class: 'friend-name', href: routeHash('profile', { uid: user.uid }) }, user.name),
            h(
              'span',
              { class: 'friend-meta' },
              h('span', { class: `state-label state-${state}` }, STATE_LABEL[state]),
              ' · ',
              elo === null ? 'Sin clasificar' : `${elo} ELO`,
            ),
          ),
          retar,
        )
      }),
    )
  }

  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-lobby' },
      h('div', { class: 'screen-head' }, hello, h('p', { class: 'lede' }, 'Elige a un amigo conectado y rétale.')),
      h(
        'div',
        { class: 'lobby-layout' },
        h('section', { class: 'panel panel-games', 'aria-labelledby': 'games-title' }, h('h2', { id: 'games-title' }, 'Juegos'), gamesGrid),
        h(
          'section',
          { class: 'panel panel-friends', 'aria-labelledby': 'friends-title' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'friends-title' }, 'Amigos'), friendsCount),
          friendsList,
        ),
      ),
    ),
  )
  renderFriends()

  let gotUsers = false
  let gotPresence = false
  const unUsers = watchUsers((list) => {
    users = list
    gotUsers = true
    loaded = gotUsers && gotPresence
    renderFriends()
  })
  const unPresence = watchPresence((m) => {
    presence = m
    gotPresence = true
    loaded = gotUsers && gotPresence
    renderFriends()
  })

  // El aviso "Tienes una partida en curso" lo pone el marco (active-match-banner).
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    renderFriends()
  })

  return () => {
    unActive()
    unUsers()
    unPresence()
    closeFlow?.()
  }
}
