import { globalRating } from '../../core/elo'
import { listMatchesOf, watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { rankings, watchUsers } from '../../core/users'
import { GAME_CATALOG } from '../catalog'
import { watchChampion, withTrophy } from '../champion'
import { avatarThumb, statusDot } from '../components/avatar-thumb'
import { gameIcon } from '../components/game-icon'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { mountTicker } from '../components/ticker'
import { mountTournamentCard } from '../components/tournament-card'
import { h, type Cleanup } from '../dom'
import { dismissInstallHint, installHintWanted } from '../install-hint'
import { sortFriends } from '../friends'
import { routeHash } from '../router'
import { currentStreak } from '../stats'
import { subscribeMenuPhoto } from '../menu-photo-cache'

export type MenuParams = { uid: string }

/** Amigos que caben en la pestaña; el resto, en «ver todos». */
const MAX_FRIENDS = 6

const STATE_TEXT: Record<PresenceState, string> = {
  online: 'Conectado · libre',
  playing: 'Jugando',
  offline: 'Desconectado',
}

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Llama de la racha (trazo de la maqueta). */
function flame(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '22')
  svg.setAttribute('height', '22')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'flame')
  // Marcado estático y propio.
  svg.innerHTML =
    '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 2 1 3 2 3 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
  return svg
}

const firstName = (u: Pick<UserDoc, 'name'>): string => u.name.trim().split(/\s+/)[0] ?? u.name

/** Portada: saludo, mosaico de cuatro pestañas y rótulo de noticias. */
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

  const hello = h('h1', { class: 'menu-hello' }, 'Hola')

  // ---- ¡A jugar!! ----
  const playKicker = h('span', { class: 'tile-kicker' })
  const playIcons = h(
    'span',
    { class: 'play-icons', 'aria-hidden': 'true' },
    ...GAME_CATALOG.map((g, i) =>
      h('span', { class: 'play-icon', style: `--c:${g.color};animation-delay:${(i * 0.15).toFixed(2)}s` }, gameIcon(g.id, 30)),
    ),
  )
  const play = h(
    'a',
    { class: 'menu-tile tile-play no-photo', href: routeHash('juegos') },
    playKicker,
    h('span', { class: 'play-title' }, '¡A', h('br'), 'jugar!!'),
    playIcons,
    h('span', { class: 'play-cta' }, 'Elegir juego'),
    h('span', { class: 'play-ball', 'aria-hidden': 'true' }),
  )

  // ---- Amigos ----
  const friendsAll = h('a', { class: 'tile-link', href: routeHash('amigos') })
  const friendsList = h('ul', { class: 'mf-list', 'aria-label': 'Amigos' })
  const friendsTile = h(
    'section',
    { class: 'menu-tile tile-friends', 'aria-labelledby': 'menu-friends-title' },
    h('div', { class: 'tile-head' }, h('h2', { id: 'menu-friends-title' }, 'Amigos'), friendsAll),
    friendsList,
  )

  // ---- Clasificación ----
  const podium = h('div', { class: 'mini-podium' })
  const rankTile = h(
    'a',
    { class: 'menu-tile tile-rank', href: routeHash('rankings') },
    h('h2', {}, 'Clasificación'),
    podium,
  )

  // ---- Perfil ----
  const profilePic = h('span', { class: 'mp-pic' })
  const profileElo = h('span', { class: 'mp-elo' }, '—')
  const streakBadge = h('span', { class: 'menu-streak', hidden: true })
  const profileTile = h(
    'a',
    { class: 'menu-tile tile-profile', href: routeHash('profile', { uid: params.uid }) },
    h('h2', {}, 'Perfil'),
    h(
      'span',
      { class: 'mp-row' },
      profilePic,
      h('span', { class: 'mp-figs' }, profileElo, h('span', { class: 'mp-elo-label' }, 'ELO global')),
    ),
    streakBadge,
  )

  const paintPlay = (): void => {
    const free = sortFriends(users, presence, params.uid).filter((f) => f.state === 'online').length
    playKicker.textContent = `${GAME_CATALOG.length} JUEGOS · ${free} ${free === 1 ? 'AMIGO LIBRE' : 'AMIGOS LIBRES'}`
  }

  const paintFriends = (): void => {
    if (!gotUsers || !gotPresence) {
      friendsAll.textContent = 'ver todos ›'
      friendsList.replaceChildren(h('li', { class: 'mf-empty' }, 'Cargando amigos…'))
      return
    }
    const friends = sortFriends(users, presence, params.uid)
    const connected = friends.filter((f) => f.state !== 'offline').length
    friendsAll.textContent = `${connected} conectado${connected === 1 ? '' : 's'} · ver todos ›`
    if (friends.length === 0) {
      friendsList.replaceChildren(h('li', { class: 'mf-empty' }, 'Aún no ha entrado nadie más.'))
      return
    }
    friendsList.replaceChildren(
      ...friends.slice(0, MAX_FRIENDS).map(({ user, state }) => {
        let retar: HTMLButtonElement | null = null
        if (state === 'online') {
          retar = h(
            'button',
            {
              class: 'btn-amber mf-retar',
              type: 'button',
              'aria-label': `Retar a ${user.name}`,
              disabled: busy,
              title: busy ? BUSY_TITLE : null,
            },
            'Retar',
          )
          retar.addEventListener('click', () => {
            closeFlow?.()
            closeFlow = startChallengeFlow({ me: params.uid, opponent: user })
          })
        }
        return h(
          'li',
          { class: `mf is-${state}` },
          h(
            'span',
            { class: 'mf-pic' },
            avatarThumb(user, 44),
            statusDot(state),
            state === 'offline' ? null : h('span', { class: `mf-ping dot-${state}`, 'aria-hidden': 'true' }),
          ),
          h(
            'span',
            { class: 'mf-main' },
            h('span', { class: 'mf-name' }, withTrophy(user.name, user.uid, champion)),
            h('span', { class: `mf-state state-${state}` }, STATE_TEXT[state]),
          ),
          retar,
        )
      }),
    )
  }

  const paintPodium = (): void => {
    const top = rankings(users, 'global')
      .filter((r) => r.value !== null)
      .slice(0, 3)
    if (top.length === 0) {
      podium.replaceChildren(h('span', { class: 'mini-podium-empty' }, 'Aún nadie clasificado'))
      return
    }
    // Orden visual de podio: 2.º, 1.º, 3.º.
    const order = [1, 0, 2].filter((i) => i < top.length)
    podium.replaceChildren(
      ...order.map((i) =>
        h(
          'span',
          { class: `mini-podium-col pos-${i + 1}`, 'data-pos': String(i + 1) },
          h('span', { class: 'mini-podium-name' }, withTrophy(firstName(top[i].user), top[i].user.uid, champion)),
          h('span', { class: 'mini-podium-bar' }, String(i + 1)),
        ),
      ),
    )
  }

  const paintProfile = (): void => {
    const me = users.find((u) => u.uid === params.uid)
    if (me) {
      hello.textContent = `Hola, ${withTrophy(firstName(me), me.uid, champion)}`
      profilePic.replaceChildren(avatarThumb(me, 52))
      profileElo.textContent = String(globalRating(me.ratings ?? {}) ?? '—')
    }
    streakBadge.hidden = streak < 2
    streakBadge.replaceChildren(...(streak < 2 ? [] : [flame(), `Racha de ${streak} victorias`]))
  }

  const paintAll = (): void => {
    paintPlay()
    paintFriends()
    paintPodium()
    paintProfile()
  }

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
      { class: 'screen screen-menu' },
      hello,
      tournamentHost,
      h('div', { class: 'menu-grid' }, play, friendsTile, rankTile, profileTile),
      installHint,
    ),
    tickerHost,
  )
  paintAll()

  const unChampion = watchChampion((c) => {
    if (c === champion) return
    champion = c
    paintAll()
  })
  const unUsers = watchUsers((list) => {
    users = list
    gotUsers = true
    paintAll()
    tournament.update({ users })
  })
  const unPresence = watchPresence((m) => {
    presence = m
    gotPresence = true
    paintPlay()
    paintFriends()
    tournament.update({ presence })
  })
  // El aviso "Tienes una partida en curso" lo pone el marco (active-match-banner).
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    paintFriends()
    tournament.update({ busy })
  })
  const unPhoto = subscribeMenuPhoto((dataUrl) => {
    if (dataUrl) {
      play.style.setProperty('--photo', `url("${dataUrl}")`)
      play.classList.remove('no-photo')
    } else {
      play.style.removeProperty('--photo')
      play.classList.add('no-photo')
    }
  })
  listMatchesOf(params.uid)
    .then((list) => {
      if (disposed) return
      streak = currentStreak(list, params.uid)
      paintProfile()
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
