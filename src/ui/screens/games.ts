import { watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { GAME_CATALOG } from '../catalog'
import { avatarCanvas } from '../avatar-canvas'
import { gameIcon } from '../components/game-icon'
import { gameScene } from '../components/game-scene'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { shortNames, sticker, stickerTint } from '../components/sticker'
import { h, type Cleanup } from '../dom'
import { sortFriends, type Friend } from '../friends'
import { navigate, routeHash } from '../router'
import { wrapIndex } from '../stats'

export type GamesParams = {
  uid: string
  game?: string
  /** Se llama justo antes de que el carrusel ponga el juego en el hash. */
  onGame?: (game: string) => void
}

/** Desplazamiento horizontal mínimo (px) para que un gesto cuente como deslizar. */
const SWIPE_MIN = 50

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'

/** Jugar: pestañas de juegos, su escenario con mi personaje, los rivales libres y los botones de retar y entrenar. */
export function render(container: HTMLElement, params: GamesParams): Cleanup {
  const n = GAME_CATALOG.length
  const initial = GAME_CATALOG.findIndex((g) => g.id === params.game)
  let sel = initial < 0 ? 0 : initial
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let busy = false
  let closeFlow: (() => void) | null = null
  let swipeX: number | null = null

  /** Rival elegido; si deja de estar libre, pasa al primero de la lista. */
  let rival: string | null = null

  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' })
  const count = h('p', { class: 'al-note' })
  const stage = h('div', { class: 'jc-stage' })
  const thumbs = GAME_CATALOG.map((g, i) => {
    const b = h('button', { class: 'jc-thumb', type: 'button', 'aria-label': g.name }, gameIcon(g.id, 46), h('span', { class: 'jc-thumb-name' }, g.name))
    b.addEventListener('click', () => go(i))
    return b
  })
  const thumbRow = h('div', { class: 'jc-thumbs al-tabs', role: 'group', 'aria-label': 'Juegos' }, ...thumbs)

  const freeFriends = () => sortFriends(users, presence, params.uid).filter((f) => f.state === 'online')

  /** Partes de la tarjeta que cambian con presencia, usuarios o partidas (se actualizan en sitio). */
  type Card = { pic: HTMLElement; elo: HTMLElement; games: HTMLElement; rivals: HTMLElement; btn: HTMLButtonElement; ready: boolean }
  let card: Card | null = null
  let picKey = ''
  let rivalsKey = ''

  const pick = (uid: string): void => {
    rival = uid
    updateCard()
  }

  const paintRivals = (c: Card, free: Friend[]): void => {
    const game = GAME_CATALOG[sel].id
    const order = users.map((u) => u.uid).sort()
    const names = shortNames(users)
    const key = JSON.stringify([game, free.map(({ user }) => [user.uid, names.get(user.uid), user.avatar, ratingOf(user, game).elo, ratingOf(user, game).games])])
    if (key !== rivalsKey) {
      rivalsKey = key
      const focused = c.rivals.contains(document.activeElement) ? (document.activeElement as HTMLElement).closest('li')?.dataset.uid : undefined
      c.rivals.replaceChildren(
        ...(free.length === 0
          ? [h('li', { class: 'jc-empty' }, 'No hay nadie libre ahora mismo')]
          : free.map(({ user, state }) => {
              const r = ratingOf(user, game)
              return h(
                'li',
                { class: 'jc-rival', 'data-uid': user.uid },
                sticker({
                  user,
                  name: names.get(user.uid) ?? user.name,
                  elo: r.games > 0 ? r.elo : null,
                  state,
                  tint: stickerTint(order.indexOf(user.uid)),
                  picked: false,
                  onChallenge: () => pick(user.uid),
                }),
              )
            })),
      )
      if (focused) c.rivals.querySelector<HTMLElement>(`[data-uid="${CSS.escape(focused)}"] button`)?.focus()
    }
    for (const li of c.rivals.querySelectorAll<HTMLElement>('.jc-rival')) {
      li.firstElementChild!.setAttribute('aria-pressed', String(li.dataset.uid === rival))
    }
  }

  /** Actualiza cifras, rivales y botón sin rehacer la tarjeta: el foco y la animación se conservan. */
  const updateCard = (): void => {
    const c = card
    if (!c) return
    const g = GAME_CATALOG[sel]
    const me = users.find((u) => u.uid === params.uid)
    const r = me ? ratingOf(me, g.id) : null
    const played = r?.games ?? 0
    c.elo.textContent = r && played > 0 ? String(r.elo) : '—'
    c.games.textContent = played === 0 ? 'Aún no has jugado' : played === 1 ? '1 partida' : `${played} partidas`
    const key = JSON.stringify(me?.avatar ?? null)
    if (key !== picKey) {
      picKey = key
      c.pic.replaceChildren(...(me?.avatar ? [avatarCanvas(me.avatar, 260)] : []))
    }
    const free = freeFriends()
    count.textContent = free.length === 1 ? '1 libre' : `${free.length} libres`
    if (!free.some((f) => f.user.uid === rival)) rival = free[0]?.user.uid ?? null
    paintRivals(c, free)
    const opponent = free.find((f) => f.user.uid === rival)?.user
    c.btn.textContent = !c.ready ? 'Próximamente' : busy ? 'Termina tu partida' : opponent ? `Retar a ${shortNames(users).get(opponent.uid)}` : 'Retar'
    c.btn.disabled = !c.ready || busy || !opponent
    if (c.ready && busy) c.btn.title = BUSY_TITLE
    else c.btn.removeAttribute('title')
  }

  /** Reconstruye la tarjeta entera (solo al cambiar de juego). */
  const paintCard = (animate = false): void => {
    const g = GAME_CATALOG[sel]
    const btn = h('button', { class: 'jc-play al-cta', type: 'button' })
    btn.addEventListener('click', () => {
      const opponent = users.find((u) => u.uid === rival)
      if (!opponent) return
      closeFlow?.()
      closeFlow = startChallengeFlow({ me: params.uid, opponent, game: g.id })
    })
    // Entrenar no depende de nadie: ni de rivales libres ni de tener una partida a medias.
    const train = h('button', { class: 'jc-train', type: 'button' }, 'Entrenar')
    train.hidden = !getGame(g.id)?.practice
    train.addEventListener('click', () => navigate(routeHash('entrenar', { game: g.id })))
    const c: Card = {
      pic: h('div', { class: 'jc-me' }),
      elo: h('div', { class: 'jc-elo' }),
      games: h('div', { class: 'jc-games' }),
      rivals: h('ul', { class: 'jc-rivals', 'aria-label': 'Elige rival' }),
      btn,
      ready: getGame(g.id) !== undefined,
    }
    card = c
    picKey = rivalsKey = ''
    updateCard()
    stage.replaceChildren(
      h(
        'section',
        { class: `jc-card${animate ? ' is-entering' : ''}`, 'aria-label': g.name },
        h('div', { class: 'jc-art', 'aria-hidden': 'true' }, gameScene(g.id), c.pic),
        h(
          'div',
          { class: 'jc-info' },
          h(
            'div',
            { class: 'jc-head' },
            h('div', {}, h('h2', { class: 'jc-name' }, g.name), h('div', { class: 'jc-blurb' }, g.blurb), c.games),
            h('div', { class: 'jc-figs' }, c.elo, h('div', {}, 'Tu ELO')),
          ),
          c.rivals,
        ),
        h('div', { class: 'jc-actions' }, btn, train),
      ),
    )
  }

  /** Marca la pestaña elegida (sin rehacer la tarjeta). */
  const paintThumbs = (): void => {
    thumbs.forEach((b, i) => {
      b.classList.toggle('is-sel', i === sel)
      if (i === sel) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
    })
  }

  function go(i: number): void {
    sel = wrapIndex(i, n)
    live.textContent = GAME_CATALOG[sel].name
    paintCard(true)
    paintThumbs()
    params.onGame?.(GAME_CATALOG[sel].id)
    navigate(routeHash('juegos', { game: GAME_CATALOG[sel].id }), { replace: true })
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'ArrowRight') go(sel + 1)
    else if (e.key === 'ArrowLeft') go(sel - 1)
  }
  document.addEventListener('keydown', onKey)

  stage.addEventListener('pointerdown', (e) => {
    swipeX = (e as PointerEvent).clientX
  })
  stage.addEventListener('pointerup', (e) => {
    if (swipeX === null) return
    const dx = (e as PointerEvent).clientX - swipeX
    swipeX = null
    if (Math.abs(dx) >= SWIPE_MIN) go(sel + (dx < 0 ? 1 : -1))
  })
  stage.addEventListener('pointercancel', () => {
    swipeX = null
  })

  container.replaceChildren(
    h(
      'main',
      { class: 'screen al screen-games' },
      h('div', { class: 'al-top' }, h('h1', {}, 'Jugar'), count),
      thumbRow,
      stage,
      live,
    ),
  )
  paintCard()
  paintThumbs()

  const unUsers = watchUsers((list) => {
    users = list
    updateCard()
  })
  const unPresence = watchPresence((m) => {
    presence = m
    updateCard()
  })
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    updateCard()
  })

  return () => {
    document.removeEventListener('keydown', onKey)
    unUsers()
    unPresence()
    unActive()
    closeFlow?.()
  }
}
