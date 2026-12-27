import { globalRating } from '../../core/elo'
import { listMatchesOf, watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { rankings, watchUsers } from '../../core/users'
import { GAME_CATALOG } from '../catalog'
import { watchChampion } from '../champion'
import { gameIcon } from '../components/game-icon'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { shortNames, sticker, stickerTint } from '../components/sticker'
import { mountTicker } from '../components/ticker'
import { mountTournamentCard } from '../components/tournament-card'
import { h, type Cleanup } from '../dom'
import { dismissInstallHint, installHintWanted } from '../install-hint'
import { sortFriends } from '../friends'
import { routeHash } from '../router'
import { currentStreak } from '../stats'
import { subscribeMenuPhoto } from '../menu-photo-cache'

export type MenuParams = { uid: string }

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'

/** Grupo: la página del álbum con el cromo de cada persona, el torneo, los juegos y la foto. */
export function render(container: HTMLElement, params: MenuParams): Cleanup {
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let gotUsers = false
  let gotPresence = false
  /** Con una partida a medias no se puede retar (la aceptación fallaría por ocupado). */
  let busy = false
  let streak = 0
  let disposed = false
  let champion: string | null = null
  let closeFlow: (() => void) | null = null

  const count = h('a', { class: 'album-count', href: routeHash('amigos') })
  const hint = h('p', { class: 'album-hint' })
  const album = h('ul', { class: 'album-page', 'aria-label': 'Cromos del grupo' })

  const paintAlbum = (): void => {
    if (!gotUsers || !gotPresence) {
      count.textContent = ''
      hint.textContent = ''
      album.replaceChildren(h('li', { class: 'album-empty' }, 'Abriendo el álbum…'))
      return
    }
    const friends = sortFriends(users, presence, params.uid)
    const me = users.find((u) => u.uid === params.uid)
    const here = friends.filter((f) => f.state !== 'offline').length + (me ? 1 : 0)
    const free = friends.some((f) => f.state === 'online')
    count.textContent = `${here} de ${users.length} aquí`
    hint.textContent = busy ? 'Termina tu partida para poder retar' : free ? 'Toca un cromo para retar' : 'No hay nadie libre ahora'

    const names = shortNames(users)
    const leader = rankings(users, 'global').find((r) => r.value !== null)?.user.uid
    // Por uid: el color de cada cromo no cambia cuando alguien entra o sale.
    const order = users.map((u) => u.uid).sort()
    const cell = (user: UserDoc, state: PresenceState): HTMLElement => {
      const mine = user.uid === params.uid
      return h(
        'li',
        { class: mine ? 'album-cell is-me' : 'album-cell' },
        sticker({
          user,
          name: names.get(user.uid) ?? user.name,
          elo: globalRating(user.ratings ?? {}),
          state,
          tint: stickerTint(order.indexOf(user.uid)),
          me: mine,
          foil: user.uid === leader,
          champion: user.uid === champion,
          busyTitle: busy ? BUSY_TITLE : null,
          onChallenge: () => {
            closeFlow?.()
            closeFlow = startChallengeFlow({ me: params.uid, opponent: user })
          },
        }),
        mine && streak >= 2 ? h('span', { class: 'sticker-streak' }, `Racha de ${streak}`) : null,
      )
    }
    album.replaceChildren(...(me ? [cell(me, 'online')] : []), ...friends.map((f) => cell(f.user, f.state)))
  }

  const gamesRow = h(
    'nav',
    { class: 'album-games', 'aria-label': 'Juegos' },
    ...GAME_CATALOG.map((g) => h('a', { href: routeHash('juegos', { game: g.id }) }, gameIcon(g.id, 50), g.name)),
  )

  const photo = h('figure', { class: 'album-photo', hidden: true })
  // Tarjeta del torneo: solo se ve con un torneo abierto.
  const tournamentHost = h('div', { class: 'menu-tournament', hidden: true })
  const tournament = mountTournamentCard(tournamentHost, { uid: params.uid, users, presence, busy })
  const tickerHost = h('div', { class: 'menu-ticker' })

  let installHint: HTMLElement | null = null
  if (installHintWanted()) {
    const close = h('button', { class: 'install-hint-close', type: 'button', 'aria-label': 'Cerrar aviso de instalación' }, '×')
    installHint = h('p', { class: 'install-hint', role: 'note' }, h('span', {}, 'Instálala: Compartir → Añadir a pantalla de inicio'), close)
    close.addEventListener('click', () => {
      dismissInstallHint()
      installHint?.remove()
    })
  }
  container.replaceChildren(
    h(
      'main',
      { class: 'screen al screen-menu' },
      h('h1', { class: 'sr-only' }, 'Grupo'),
      tournamentHost,
      h('section', { class: 'album', 'aria-label': 'Álbum' }, h('div', { class: 'album-top' }, hint, count), album),
      gamesRow,
      photo,
      tickerHost,
      installHint,
    ),
  )
  paintAlbum()

  const unChampion = watchChampion((c) => {
    if (c === champion) return
    champion = c
    paintAlbum()
  })
  const unUsers = watchUsers((list) => {
    users = list
    gotUsers = true
    paintAlbum()
    tournament.update({ users })
  })
  const unPresence = watchPresence((m) => {
    presence = m
    gotPresence = true
    paintAlbum()
    tournament.update({ presence })
  })
  // El aviso "Tienes una partida en curso" lo pone el marco (active-match-banner).
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    paintAlbum()
    tournament.update({ busy })
  })
  const unPhoto = subscribeMenuPhoto((dataUrl) => {
    photo.hidden = !dataUrl
    photo.replaceChildren(...(dataUrl ? [h('img', { src: dataUrl, alt: 'Foto del grupo' })] : []))
  })
  listMatchesOf(params.uid)
    .then((list) => {
      if (disposed) return
      streak = currentStreak(list, params.uid)
      paintAlbum()
    })
    .catch((err) => console.error('menú: no se pudo leer la racha', err))
  const stopTicker = mountTicker(tickerHost)

  return () => {
    disposed = true
    unChampion()
    unUsers()
    unPresence()
    unActive()
    unPhoto()
    stopTicker()
    tournament.destroy()
    closeFlow?.()
  }
}
