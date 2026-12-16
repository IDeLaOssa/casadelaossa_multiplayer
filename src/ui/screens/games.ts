import type { GameId } from '../../core/contracts'
import { watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { GAME_CATALOG } from '../catalog'
import { avatarThumb, statusDot } from '../components/avatar-thumb'
import { gameIcon } from '../components/game-icon'
import { openModal, type Modal } from '../components/modal'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { h, type Cleanup } from '../dom'
import { sortFriends } from '../friends'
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

/** Carrusel de juegos: uno a pantalla completa y, debajo, las miniaturas. */
export function render(container: HTMLElement, params: GamesParams): Cleanup {
  const n = GAME_CATALOG.length
  const initial = GAME_CATALOG.findIndex((g) => g.id === params.game)
  let sel = initial < 0 ? 0 : initial
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let busy = false
  let modal: Modal | null = null
  let closeFlow: (() => void) | null = null
  let swipeX: number | null = null

  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' })
  const stage = h('div', { class: 'jc-stage' })
  const prev = h('button', { class: 'jc-arrow', type: 'button', 'aria-label': 'Juego anterior' }, '‹')
  const next = h('button', { class: 'jc-arrow', type: 'button', 'aria-label': 'Juego siguiente' }, '›')
  const thumbs = GAME_CATALOG.map((g, i) => {
    const b = h(
      'button',
      { class: 'jc-thumb', type: 'button', style: `--c:${g.color}`, 'aria-label': g.name },
      gameIcon(g.id, 36),
      h('span', { class: 'jc-thumb-name' }, g.name),
    )
    b.addEventListener('click', () => go(i))
    return b
  })
  const thumbRow = h('div', { class: 'jc-thumbs' }, ...thumbs)

  const freeFriends = () => sortFriends(users, presence, params.uid).filter((f) => f.state === 'online')

  const closeModal = (): void => {
    modal?.close()
    modal = null
  }

  const openPicker = (game: GameId): void => {
    closeModal()
    const name = GAME_CATALOG.find((g) => g.id === game)?.name ?? game
    const m = openModal(`Jugar a ${name}`, {
      className: 'jc-modal',
      onClose: () => {
        m.close()
        if (modal === m) modal = null
      },
    })
    modal = m
    const free = freeFriends()
    if (free.length === 0) {
      m.body.append(h('p', { class: 'jc-empty' }, 'No hay nadie libre ahora mismo'))
    } else {
      m.body.append(
        h(
          'ul',
          { class: 'mf-list', 'aria-label': 'Amigos libres' },
          ...free.map(({ user, state }) => {
            const pick = h(
              'button',
              { class: 'jc-friend', type: 'button', 'aria-label': `Retar a ${user.name}` },
              h('span', { class: 'mf-pic' }, avatarThumb(user, 44), statusDot(state)),
              h('span', { class: 'mf-name' }, user.name),
            )
            pick.addEventListener('click', () => {
              closeModal()
              closeFlow?.()
              closeFlow = startChallengeFlow({ me: params.uid, opponent: user, game })
            })
            return h('li', {}, pick)
          }),
        ),
      )
    }
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cancelar')
    cancel.addEventListener('click', closeModal)
    m.body.append(h('div', { class: 'row-actions' }, cancel))
  }

  /** Partes de la tarjeta que cambian con presencia, usuarios o partidas (se actualizan en sitio). */
  let stats: { elo: HTMLElement; games: HTMLElement; free: HTMLElement; btn: HTMLButtonElement; ready: boolean } | null = null

  /** Actualiza solo cifras y estado de JUGAR: sin reconstruir, el foco y las animaciones se conservan. */
  const updateCard = (): void => {
    const l = stats
    if (!l) return
    const g = GAME_CATALOG[sel]
    const me = users.find((u) => u.uid === params.uid)
    const r = me ? ratingOf(me, g.id) : null
    l.elo.textContent = r && r.games > 0 ? String(r.elo) : '—'
    l.games.textContent = String(r?.games ?? 0)
    l.free.textContent = String(freeFriends().length)
    l.btn.disabled = !l.ready || busy
    if (l.ready && busy) l.btn.title = BUSY_TITLE
    else l.btn.removeAttribute('title')
  }

  /** Reconstruye la tarjeta entera (solo al cambiar de juego). */
  const paintCard = (animate = false): void => {
    const g = GAME_CATALOG[sel]
    const ready = getGame(g.id) !== undefined
    const btn = h('button', { class: `jc-play${ready ? '' : ' is-soon'}`, type: 'button' }, ready ? 'JUGAR' : 'PRÓXIMAMENTE')
    if (ready) btn.addEventListener('click', () => openPicker(g.id))
    const figVal = (amber = false) => h('div', { class: `jc-fig-val${amber ? ' is-amber' : ''}` })
    const elo = figVal(true)
    const games = figVal()
    const free = figVal()
    const fig = (val: HTMLElement, label: string) => h('div', { class: 'jc-fig' }, val, h('div', { class: 'jc-fig-label' }, label))
    const card = h(
      'section',
      { class: `jc-card${animate ? ' is-entering' : ''}`, style: `--c:${g.color}`, 'aria-label': g.name },
      h('div', { class: 'jc-rays', 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'jc-info' },
        h('div', { class: 'jc-pos' }, `JUEGO ${sel + 1} DE ${n}`),
        h('h2', { class: 'jc-name' }, g.name),
        h('div', { class: 'jc-blurb' }, g.blurb),
        h('div', { class: 'jc-figs' }, fig(elo, 'TU ELO'), fig(games, 'PARTIDAS'), fig(free, 'RIVALES LIBRES')),
        btn,
      ),
      h('div', { class: 'jc-art', 'aria-hidden': 'true' }, gameIcon(g.id, 220)),
    )
    stats = { elo, games, free, btn, ready }
    updateCard()
    stage.replaceChildren(card)
  }

  /** Marca la miniatura elegida (sin rehacer la tarjeta). */
  const paintThumbs = (): void => {
    thumbs.forEach((b, i) => {
      b.classList.toggle('is-sel', i === sel)
      if (i === sel) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
    })
    thumbs[sel]?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }

  function go(i: number): void {
    closeModal()
    sel = wrapIndex(i, n)
    live.textContent = GAME_CATALOG[sel].name
    paintCard(true)
    paintThumbs()
    params.onGame?.(GAME_CATALOG[sel].id)
    navigate(routeHash('juegos', { game: GAME_CATALOG[sel].id }), { replace: true })
  }

  prev.addEventListener('click', () => go(sel - 1))
  next.addEventListener('click', () => go(sel + 1))

  const onKey = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
    if (modal || document.querySelector('dialog[open]')) return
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
      { class: 'screen screen-games' },
      h(
        'div',
        { class: 'jc-head' },
        h('h1', { class: 'jc-title' }, '¡A jugar!!'),
        h('p', { class: 'jc-hint' }, 'Pulsa las flechas o una miniatura.'),
      ),
      h('div', { class: 'jc-row' }, prev, stage, next),
      thumbRow,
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
    closeModal()
    closeFlow?.()
  }
}
