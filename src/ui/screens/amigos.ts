import type { GameId } from '../../core/contracts'
import { watchActiveMatches } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { GAME_CATALOG } from '../catalog'
import { watchChampion, withTrophy } from '../champion'
import { avatarThumb, STATE_LABEL } from '../components/avatar-thumb'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { h, type Cleanup } from '../dom'
import { sortFriends, type Friend } from '../friends'

export type AmigosParams = { uid: string }

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'

type CardRef = {
  el: HTMLElement
  /** Datos con los que se pintó el avatar, para rehacerlo solo si cambian. */
  avatarKey: string
  pic: HTMLElement
  name: HTMLElement
  state: HTMLElement
  elo: HTMLElement
  action: HTMLElement
  btn: HTMLButtonElement | null
  /** Aún lleva la animación de entrada (se quita en animationend para que reordenar no la reinicie). */
  fresh: boolean
}

/** Pantalla Amigos: rejilla de tarjetas con reto directo al juego elegido en los chips. */
export function render(container: HTMLElement, params: AmigosParams): Cleanup {
  const firstReady = GAME_CATALOG.find((g) => getGame(g.id) !== undefined)
  let game: GameId = (firstReady ?? GAME_CATALOG[0]).id
  let users: UserDoc[] = []
  let presence: Record<string, PresenceState> = {}
  let busy = false
  let champion: string | null = null
  let closeFlow: (() => void) | null = null
  const cards = new Map<string, CardRef>()
  // Último dato de cada amigo, para que el clic use al usuario vigente sin rehacer el botón.
  const latest = new Map<string, Friend>()

  const summary = h('div', { class: 'am-summary', 'aria-live': 'polite' })
  const grid = h('div', { class: 'am-grid' })
  const empty = h('p', { class: 'am-empty' }, 'Aún no hay amigos. Cuando otras personas entren, saldrán aquí.')

  const chips = GAME_CATALOG.map((g) => {
    const ready = getGame(g.id) !== undefined
    const b = h(
      'button',
      {
        class: 'am-chip',
        type: 'button',
        disabled: !ready,
        title: ready ? null : 'Próximamente',
        'aria-pressed': 'false',
      },
      g.name,
    )
    b.addEventListener('click', () => {
      game = g.id
      paintChips()
      paintAll()
    })
    return { id: g.id, el: b }
  })

  const paintChips = (): void => {
    for (const c of chips) c.el.setAttribute('aria-pressed', c.id === game ? 'true' : 'false')
  }

  const gameName = (): string => GAME_CATALOG.find((g) => g.id === game)?.name ?? game

  const makeCard = (): CardRef => {
    const pic = h('div', { class: 'am-pic' })
    const name = h('div', { class: 'am-name' })
    const state = h('div', { class: 'am-state' })
    const elo = h('div', { class: 'am-elo' })
    const action = h('div', { class: 'am-action' })
    const el = h('div', { class: 'am-card' }, pic, name, state, elo, action)
    const ref: CardRef = { el, avatarKey: '', pic, name, state, elo, action, btn: null, fresh: true }
    el.addEventListener('animationend', (e) => {
      if (e.target !== el) return
      ref.fresh = false
      el.classList.remove('is-new')
    })
    return ref
  }

  /** Pinta una tarjeta en sitio: solo toca lo que cambia, para no perder el foco del botón. */
  const paintCard = (ref: CardRef, f: Friend): void => {
    const { user, state } = f
    const key = JSON.stringify([user.name, user.avatar ?? null, state])
    if (key !== ref.avatarKey) {
      ref.avatarKey = key
      ref.pic.replaceChildren(avatarThumb(user, 70), h('span', { class: `am-dot dot-${state}`, 'aria-hidden': 'true' }))
    }
    ref.el.className = `am-card is-${state}${state === 'offline' ? ' is-off' : ''}${ref.fresh ? ' is-new' : ''}`
    setText(ref.name, withTrophy(user.name, user.uid, champion))
    setText(ref.state, state === 'online' ? `${STATE_LABEL.online} · libre` : STATE_LABEL[state])
    ref.state.dataset.state = state
    const r = ratingOf(user, game)
    setText(ref.elo, `ELO ${r.games > 0 ? r.elo : '—'}`)

    if (state !== 'online') {
      if (ref.btn) {
        ref.btn.remove()
        ref.btn = null
      }
      return
    }
    if (!ref.btn) {
      const btn = h('button', { class: 'am-retar', type: 'button' })
      btn.addEventListener('click', () => {
        const opponent = latest.get(user.uid)?.user ?? user
        closeFlow?.()
        closeFlow = startChallengeFlow({ me: params.uid, opponent, game })
      })
      ref.btn = btn
      ref.action.append(btn)
    }
    setText(ref.btn, `Retar a ${gameName()}`)
    ref.btn.setAttribute('aria-label', `Retar a ${user.name} a ${gameName()}`)
    ref.btn.disabled = busy
    if (busy) ref.btn.title = BUSY_TITLE
    else ref.btn.removeAttribute('title')
  }

  const paintAll = (): void => {
    const list = sortFriends(users, presence, params.uid)
    const active = document.activeElement
    const seen = new Set<string>()
    list.forEach((f) => {
      seen.add(f.user.uid)
      let ref = cards.get(f.user.uid)
      if (!ref) {
        ref = makeCard()
        cards.set(f.user.uid, ref)
      }
      latest.set(f.user.uid, f)
      paintCard(ref, f)
    })
    for (const [uid, ref] of cards) {
      if (!seen.has(uid)) {
        ref.el.remove()
        cards.delete(uid)
        latest.delete(uid)
      }
    }
    // Solo se mueve lo que está fuera de sitio, y se devuelve el foco si se perdió.
    const wanted = list.map((f) => cards.get(f.user.uid)!.el)
    const same = wanted.length === grid.children.length && wanted.every((el, i) => grid.children[i] === el)
    if (!same) {
      wanted.forEach((el, i) => {
        if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null)
      })
      if (active instanceof HTMLElement && grid.contains(active) && document.activeElement !== active) active.focus()
    }
    empty.hidden = list.length > 0
    const n = (s: PresenceState): number => list.filter((f) => f.state === s).length
    setText(summary, `${n('online')} conectados · ${n('playing')} jugando · ${n('offline')} desconectados`)
  }

  paintChips()
  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-amigos' },
      h('div', { class: 'am-head' }, h('h1', { class: 'am-title' }, 'Amigos'), summary),
      h('div', { class: 'am-chips', role: 'group', 'aria-label': 'Retar a' }, h('span', { class: 'am-chips-label' }, 'Retar a:'), ...chips.map((c) => c.el)),
      grid,
      empty,
    ),
  )
  paintAll()

  const unChampion = watchChampion((c) => {
    champion = c
    paintAll()
  })
  const unUsers = watchUsers((list) => {
    users = list
    paintAll()
  })
  const unPresence = watchPresence((m) => {
    presence = m
    paintAll()
  })
  const unActive = watchActiveMatches(params.uid, (list) => {
    busy = list.length > 0
    paintAll()
  })

  return () => {
    unChampion()
    unUsers()
    unPresence()
    unActive()
    closeFlow?.()
    closeFlow = null
  }
}

/** Escribe el texto solo si cambia, para no tocar el DOM sin necesidad. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text
}
