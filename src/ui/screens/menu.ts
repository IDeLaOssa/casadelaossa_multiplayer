import { globalRating } from '../../core/elo'
import { watchActiveMatches, watchGroupActiveMatches, watchRecentMatches, type MatchWithId } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { GAME_CATALOG, gameName, headToHead } from '../catalog'
import { watchChampion } from '../champion'
import { gameIcon } from '../components/game-icon'
import { loadMatchesCached } from '../components/h2h-line'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { shortNames, sticker, stickerTint } from '../components/sticker'
import { mountTicker } from '../components/ticker'
import { mountTournamentCard } from '../components/tournament-card'
import { h, type Cleanup } from '../dom'
import { sortFriends } from '../friends'
import { badgeList } from '../group/badges'
import { createField, type FieldHandle, type PersonView } from '../group/field'
import { bannerText, bestGame, captainOf, crew, duelText, timeBand, weekStreaks } from '../group/model'
import { gamesStrip, rankingList, recentList } from '../group/panels'
import { openPersonCard, type CardData, type CardHandle } from '../group/person-card'
import { dismissInstallHint, installHintWanted } from '../install-hint'
import { subscribeMenuPhoto } from '../menu-photo-cache'
import { routeHash } from '../router'

export type MenuParams = { uid: string }

/** Desde este ancho, el campo; por debajo, la página de cromos. */
const WIDE = '(min-width: 901px)'
const WEEK_MS = 7 * 86_400_000
/** Sin usuarios o presencia tras este tiempo, se dice qué hacer. */
const SLOW_MS = 10_000
const FAILED = 'No se ha podido cargar el grupo. Recarga la página'

/** Grupo: el equipo en el campo (escritorio) o la página del álbum (móvil). */
export function render(container: HTMLElement, params: MenuParams): Cleanup {
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let gotUsers = false
  let gotPresence = false
  /** Falló una escucha o tarda demasiado; deja de importar si llegan los datos. */
  let failed = false
  /** Con una partida a medias no se puede retar (la aceptación fallaría por ocupado). */
  let busy = false
  let active: MatchWithId[] = []
  let recent: MatchWithId[] = []
  let champion: string | null = null
  let closeFlow: (() => void) | null = null
  let disposed = false

  const media = typeof matchMedia === 'function' ? matchMedia(WIDE) : null
  let wide = false

  // ---- piezas comunes a los dos diseños ----
  const photo = h('figure', { class: 'album-photo', hidden: true })
  // Tarjeta del torneo: solo se ve con un torneo abierto.
  const tournamentHost = h('div', { class: 'menu-tournament', hidden: true })
  const tournament = mountTournamentCard(tournamentHost, { uid: params.uid, users, presence, busy })

  let installHint: HTMLElement | null = null
  if (installHintWanted()) {
    const close = h('button', { class: 'install-hint-close', type: 'button', 'aria-label': 'Cerrar aviso de instalación' }, '×')
    installHint = h('p', { class: 'install-hint', role: 'note' }, h('span', {}, 'Instálala: Compartir → Añadir a pantalla de inicio'), close)
    close.addEventListener('click', () => {
      dismissInstallHint()
      installHint?.remove()
      installHint = null
    })
  }

  const ready = (): boolean => gotUsers && gotPresence
  const stateOf = (uid: string): PresenceState => (uid === params.uid ? 'online' : (presence[uid] ?? 'offline'))
  const here = (): string => {
    const n = users.filter((u) => u.uid === params.uid || stateOf(u.uid) !== 'offline').length
    return `${n} de ${users.length} aquí`
  }

  // ---- ficha ----
  let card: CardHandle | null = null
  /** Mi historial, para el cara a cara de la ficha abierta. */
  let history: MatchWithId[] | 'error' | null = null

  const cardData = (user: UserDoc): CardData => {
    const state = stateOf(user.uid)
    const best = bestGame(user.ratings)
    const why =
      state === 'offline' ? 'No está ahora: no se le puede retar.' : state === 'playing' ? 'Está jugando: espera a que termine.' : busy ? 'Termina tu partida para poder retar.' : null
    return {
      uid: user.uid,
      name: user.name,
      elo: globalRating(user.ratings ?? {}),
      duel: history === null ? 'Mirando vuestro historial…' : history === 'error' ? 'No se ha podido leer el historial' : duelText(headToHead(history, params.uid).get(user.uid)),
      best: best ? `Su mejor juego: ${gameName(best.id)} (${best.elo})` : null,
      canRetar: state === 'online',
      why,
    }
  }

  const paintCard = (): void => {
    if (!card) return
    const user = users.find((u) => u.uid === card!.uid)
    if (!user) return card.close()
    card.update(cardData(user))
    card.place()
  }

  const openCard = (uid: string): void => {
    const again = card?.uid === uid
    card?.close()
    const user = users.find((u) => u.uid === uid)
    if (again || !user) return
    history = null
    card = openPersonCard({
      data: cardData(user),
      sheet: !wide,
      anchor: () => (wide ? (field?.anchor(uid) ?? null) : (cells.get(uid)?.el.querySelector<HTMLElement>('.sticker') ?? null)),
      onRetar: () => {
        closeFlow?.()
        closeFlow = startChallengeFlow({ me: params.uid, opponent: user })
      },
      onClose: () => {
        card = null
      },
    })
    loadMatchesCached(params.uid)
      .then((list) => {
        history = list as MatchWithId[]
        paintCard()
      })
      .catch((err) => {
        console.error('ficha: no se pudo leer el historial', err)
        history = 'error'
        paintCard()
      })
  }

  // ---- móvil: la página de cromos ----
  const count = h('a', { class: 'album-count', href: routeHash('amigos') })
  const hint = h('p', { class: 'album-hint' })
  const album = h('ul', { class: 'album-page', 'aria-label': 'Cromos del grupo' })
  /** Una celda por persona, que solo se rehace si cambia algo de su cromo. */
  const cells = new Map<string, { el: HTMLLIElement; key: string }>()

  const paintAlbum = (): void => {
    if (!ready()) {
      count.textContent = ''
      hint.textContent = ''
      album.replaceChildren(h('li', { class: 'album-empty' }, failed ? FAILED : 'Abriendo el álbum…'))
      return
    }
    const friends = sortFriends(users, presence, params.uid)
    const me = users.find((u) => u.uid === params.uid)
    const free = friends.some((f) => f.state === 'online')
    count.textContent = here()
    hint.textContent = busy ? 'Termina tu partida para poder retar' : free ? 'Toca un cromo para retar' : 'No hay nadie libre ahora'

    const names = shortNames(users)
    const captain = captainOf(users)
    const streaks = weekStreaks(recent)
    // Por uid: el color de cada cromo no cambia cuando alguien entra o sale.
    const order = users.map((u) => u.uid).sort()
    const cell = (user: UserDoc, state: PresenceState): HTMLLIElement => {
      const mine = user.uid === params.uid
      const data = {
        name: names.get(user.uid) ?? user.name,
        elo: globalRating(user.ratings ?? {}),
        state,
        tint: stickerTint(order.indexOf(user.uid)),
        foil: user.uid === captain,
        champion: user.uid === champion,
      }
      const badges = { captain: user.uid === captain, champion: false, streak: streaks.get(user.uid) ?? null }
      const key = JSON.stringify([data, badges, user.name, user.avatar])
      const old = cells.get(user.uid)
      if (old?.key === key) return old.el
      const el = old?.el ?? h('li', { class: mine ? 'album-cell is-me' : 'album-cell' })
      const focused = el.contains(document.activeElement)
      const piece = sticker({ user, ...data, me: mine, badges: badgeList(badges), onOpen: () => openCard(user.uid) })
      piece.classList.add('person')
      if (mine) piece.classList.add('person-me')
      el.replaceChildren(piece)
      if (focused) piece.focus({ preventScroll: true })
      cells.set(user.uid, { el, key })
      return el
    }

    const list = [...(me ? [cell(me, 'online')] : []), ...friends.map((f) => cell(f.user, f.state))]
    const focus = document.activeElement as HTMLElement | null
    // Se mueve solo lo que está fuera de sitio.
    list.forEach((el, i) => {
      if (album.children[i] !== el) album.insertBefore(el, album.children[i] ?? null)
    })
    while (album.children.length > list.length) album.lastElementChild!.remove()
    if (focus && album.contains(focus) && document.activeElement !== focus) focus.focus({ preventScroll: true })
  }

  // ---- escritorio: el campo y lo de debajo ----
  let field: FieldHandle | null = null
  const recentBody = h('div', {})
  const rankBody = h('div', {})

  const paintField = (): void => {
    if (!field) return
    const band = timeBand(new Date().getHours())
    if (!ready()) {
      field.update({ people: [], playing: [], banner: { text: failed ? FAILED : 'Abriendo el campo…', train: false }, count: '', band })
      return
    }
    const names = shortNames(users)
    const nameOf = (uid: string) => names.get(uid) ?? '¿?'
    const team = crew(users, presence, params.uid, active, Date.now())
    const captain = captainOf(users)
    const streaks = weekStreaks(recent)
    const view = (uid: string, state: PersonView['state']): PersonView => {
      const user = users.find((u) => u.uid === uid)!
      return {
        uid,
        name: nameOf(uid),
        fullName: user.name,
        avatar: user.avatar,
        state,
        me: uid === params.uid,
        elo: globalRating(user.ratings ?? {}),
        captain: uid === captain,
        champion: uid === champion,
        streak: streaks.get(uid) ?? null,
      }
    }
    const playing = team.playing.flatMap((x) => x.uids)
    const stateIn = (uid: string): PersonView['state'] => (team.free.includes(uid) ? 'free' : playing.includes(uid) ? 'playing' : 'away')
    const me = users.some((u) => u.uid === params.uid)
    const others = users
      .filter((u) => u.uid !== params.uid)
      .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.uid.localeCompare(b.uid))
    field.update({
      people: [...(me ? [view(params.uid, 'free')] : []), ...others.map((u) => view(u.uid, stateIn(u.uid)))],
      playing: team.playing,
      banner: bannerText({ busy, free: team.free.map(nameOf), playing: playing.map(nameOf) }),
      count: here(),
      band,
    })
  }

  const paintPanels = (): void => {
    if (!wide) return
    const names = shortNames(users)
    recentBody.replaceChildren(...(gotUsers ? recentList(recent, users, names, Date.now()) : []))
    rankBody.replaceChildren(...(gotUsers ? rankingList(users, params.uid, names) : []))
  }

  const paint = (): void => {
    if (wide) {
      paintField()
      paintPanels()
    } else paintAlbum()
    paintCard()
  }

  // ---- montaje ----
  const screen = h('main', { class: 'screen al screen-menu' })
  const title = h('h1', { class: 'sr-only' }, 'Grupo')
  let stopTicker: (() => void) | null = null

  const unmountLayout = (): void => {
    card?.close()
    field?.destroy()
    field = null
    stopTicker?.()
    stopTicker = null
  }

  const mountLayout = (): void => {
    unmountLayout()
    wide = !!media?.matches
    screen.classList.toggle('is-field', wide)
    if (wide) {
      field = createField({ onOpen: openCard, onLayout: () => card?.place() })
      screen.replaceChildren(
        title,
        field.el,
        h(
          'div',
          { class: 'gm-under' },
          tournamentHost,
          gamesStrip(),
          h(
            'div',
            { class: 'gm-cols' },
            h('section', { class: 'gm-panel gm-recent' }, h('h2', {}, 'Últimos partidos'), recentBody),
            h('section', { class: 'gm-panel gm-rank' }, h('h2', {}, 'Clasificación'), rankBody),
            photo,
          ),
          ...(installHint ? [installHint] : []),
        ),
      )
    } else {
      const games = h(
        'nav',
        { class: 'album-games', 'aria-label': 'Juegos' },
        ...GAME_CATALOG.map((g) => h('a', { href: routeHash('juegos', { game: g.id }) }, gameIcon(g.id, 50), g.name)),
      )
      const tickerHost = h('div', { class: 'menu-ticker' })
      screen.replaceChildren(
        title,
        tournamentHost,
        h('section', { class: 'album', 'aria-label': 'Álbum' }, h('div', { class: 'album-top' }, hint, count), album),
        games,
        photo,
        tickerHost,
        ...(installHint ? [installHint] : []),
      )
      stopTicker = mountTicker(tickerHost)
    }
    paint()
  }

  container.replaceChildren(screen)
  mountLayout()
  media?.addEventListener('change', mountLayout)

  const unChampion = watchChampion((c) => {
    if (c === champion) return
    champion = c
    paint()
  })
  const fail = (): void => {
    if (ready() || failed || disposed) return
    failed = true
    paint()
  }
  const slow = setTimeout(fail, SLOW_MS)
  const unUsers = watchUsers(
    (list) => {
      users = list
      gotUsers = true
      paint()
      tournament.update({ users })
    },
    undefined,
    fail,
  )
  const unPresence = watchPresence(
    (m) => {
      presence = m
      gotPresence = true
      paint()
      tournament.update({ presence })
    },
    undefined,
    fail,
  )
  // El aviso "Tienes una partida en curso" lo pone el marco (active-match-banner).
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    paint()
    tournament.update({ busy })
  })
  const unGroup = watchGroupActiveMatches((list) => {
    active = list
    if (wide) paintField()
  })
  const unRecent = watchRecentMatches(Date.now() - WEEK_MS, (list) => {
    recent = list
    paint()
  })
  const unPhoto = subscribeMenuPhoto((dataUrl) => {
    if (disposed) return
    photo.hidden = !dataUrl
    photo.replaceChildren(...(dataUrl ? [h('img', { src: dataUrl, alt: 'Foto del grupo' })] : []))
  })
  // La hora del estadio (y los «hoy»/«ayer») cambian solos.
  let clock = `${timeBand(new Date().getHours())}/${new Date().getDate()}`
  const minute = setInterval(() => {
    const now = `${timeBand(new Date().getHours())}/${new Date().getDate()}`
    if (now === clock) return
    clock = now
    paint()
  }, 60_000)

  return () => {
    disposed = true
    clearInterval(minute)
    clearTimeout(slow)
    media?.removeEventListener('change', mountLayout)
    unChampion()
    unUsers()
    unPresence()
    unActive()
    unGroup()
    unRecent()
    unPhoto()
    unmountLayout()
    tournament.destroy()
    closeFlow?.()
  }
}
