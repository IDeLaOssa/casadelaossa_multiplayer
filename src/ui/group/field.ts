// El campo (escritorio): pinta el reparto y conserva el nodo de cada persona
// entre repintados, para que se mueva con `transform` y no pierda el foco.

import type { GameId } from '../../core/contracts'
import type { Avatar } from '../../core/types'
import { avatarCanvas } from '../avatar-canvas'
import { GAME_CATALOG, gameName } from '../catalog'
import { gameIcon } from '../components/game-icon'
import { h } from '../dom'
import { prefersReducedMotion } from '../motion'
import { routeHash } from '../router'
import { backdrop } from './backdrop'
import { badgeList, silhouette, type Badges } from './badges'
import { fieldLayout, type FieldLayout, type Spot } from './layout'
import type { Playing, TimeBand } from './model'

export type PersonView = Badges & {
  uid: string
  /** Nombre corto de la placa. */
  name: string
  fullName: string
  avatar: Avatar | null
  state: 'free' | 'away' | 'playing'
  me: boolean
  elo: number | null
}

export type FieldView = {
  /** En el orden en que se recorren con el teclado; yo primero. */
  people: PersonView[]
  playing: Playing[]
  banner: { text: string; train: boolean }
  count: string
  band: TimeBand
}

export type FieldHandle = {
  el: HTMLElement
  update(view: FieldView): void
  /** Nodo de una persona (ancla de su ficha). */
  anchor(uid: string): HTMLElement | null
  destroy(): void
}

/** Franja del cartel y tamaño del lienzo de cada personaje. */
const TOP = 64
const CANVAS = 340
const MOVE_MS = 750

type PersonNode = { el: HTMLElement; fig: HTMLElement; plate: HTMLElement; badges: HTMLElement; face: string; text: string; state: PersonView['state'] }

export function createField(p: { onOpen: (uid: string) => void; onLayout?: () => void }): FieldHandle {
  const bg = h('div', { class: 'field-back' })
  const banner = h('p', { class: 'field-banner', role: 'status' })
  const count = h('a', { class: 'field-count', href: routeHash('amigos') })
  const crowd = h('div', { class: 'field-people' })
  const pairs = h('div', { class: 'field-pairs' })
  const el = h('section', { class: 'field', 'aria-label': 'El equipo en el campo' }, bg, banner, count, crowd, pairs)

  const nodes = new Map<string, PersonNode>()
  let view: FieldView | null = null
  let painted = ''
  let size = ''
  let moveTimer: ReturnType<typeof setTimeout> | null = null

  const create = (v: PersonView): PersonNode => {
    const fig = h('span', { class: 'fp-fig', 'aria-hidden': 'true' })
    const plate = h('span', { class: 'fp-plate' })
    const badges = h('span', { class: 'fp-badges' })
    const node = v.me
      ? h('a', { class: 'person fp person-me', 'data-uid': v.uid, href: routeHash('profile', { uid: v.uid }) }, fig, plate, badges)
      : h('button', { class: 'person fp', type: 'button', 'data-uid': v.uid, 'aria-haspopup': 'dialog' }, fig, plate, badges)
    if (!v.me) node.addEventListener('click', () => p.onOpen(v.uid))
    return { el: node, fig, plate, badges, face: '', text: '', state: v.state }
  }

  const fill = (n: PersonNode, v: PersonView): void => {
    const face = JSON.stringify(v.avatar)
    if (face !== n.face) {
      n.face = face
      n.fig.replaceChildren(v.avatar ? avatarCanvas(v.avatar, CANVAS) : silhouette())
    }
    // En pareja «Jugando» ya lo dice el cartel: en la placa queda solo para el lector de pantalla.
    const tag = v.me ? String(v.elo ?? '—') : v.state === 'free' ? 'Retar' : v.state === 'away' ? 'No está' : 'Jugando'
    const paired = !!view?.playing.some((x) => x.uids.length > 1 && x.uids.includes(v.uid))
    const text = JSON.stringify([v.name, v.fullName, tag, paired, v.captain, v.champion, v.streak])
    if (text !== n.text) {
      n.text = text
      n.plate.replaceChildren(h('span', { class: 'fp-name', title: v.fullName }, v.name), h('span', { class: paired ? 'fp-tag sr-only' : 'fp-tag' }, tag))
      n.badges.replaceChildren(...badgeList(v))
    }
    for (const state of ['free', 'away', 'playing'] as const) n.el.classList.toggle(`is-${state}`, v.state === state)
  }

  const position = (n: PersonNode, q: Spot): void => {
    const width = Math.max(q.plateW, q.s * 0.68)
    const st = n.el.style
    st.width = `${width}px`
    st.height = `${q.plateY - q.y + q.plateH}px`
    st.transform = `translate(${q.cx - width / 2}px, ${q.y}px)`
    st.setProperty('--s', `${q.s}px`)
    st.setProperty('--plate-w', `${q.plateW}px`)
    st.setProperty('--plate-h', `${q.plateH}px`)
    st.zIndex = String(Math.round(q.plateY))
    n.fig.style.transform = `scale(${q.s / CANVAS})`
    n.plate.classList.toggle('is-stacked', q.plateH >= 36)
  }

  const paintPairs = (layout: FieldLayout): void => {
    const games = new Map((view?.playing ?? []).map((x) => [x.uids.join(), x.game]))
    pairs.replaceChildren(
      ...layout.pairs.map((pair) => {
        const game = games.get(pair.uids.join()) as GameId
        const icon = gameIcon(game, Math.round(pair.icon.w))
        const at = (b: { x: number; y: number; w: number }) => `left:${b.x}px;top:${b.y}px;width:${b.w}px`
        return h(
          'div',
          { class: 'field-pair' },
          h('span', { class: 'field-pair-icon', style: at(pair.icon), title: GAME_CATALOG.some((g) => g.id === game) ? gameName(game) : null }, icon, h('span', { class: 'sr-only' }, gameName(game))),
          h('span', { class: 'field-pair-sign', style: at(pair.sign) }, 'Jugando'),
        )
      }),
    )
  }

  const layout = (): void => {
    if (!view) return
    const width = el.clientWidth || window.innerWidth
    const height = el.clientHeight || 480
    size = `${width}x${height}`
    const me = view.people.find((x) => x.me)?.uid ?? null
    const of = (state: PersonView['state']) => view!.people.filter((x) => !x.me && x.state === state).map((x) => x.uid)
    const out = fieldLayout({ width, height, top: TOP, me, free: of('free'), away: of('away'), playing: view.playing.map((x) => x.uids) })
    for (const [uid, q] of out.spots) {
      const n = nodes.get(uid)
      if (n) position(n, q)
    }
    paintPairs(out)
    const key = `${size}/${Math.round(out.horizon)}/${view.band}`
    if (key !== painted) {
      painted = key
      el.dataset.band = view.band
      bg.replaceChildren(backdrop(width, height, out.horizon, view.band))
    }
    p.onLayout?.()
  }

  const settle = (): void => {
    if (moveTimer) clearTimeout(moveTimer)
    moveTimer = null
    el.classList.remove('is-moving')
    for (const n of nodes.values()) n.el.classList.remove('is-arriving')
  }

  const update = (next: FieldView): void => {
    view = next
    const still = prefersReducedMotion()
    const moved: PersonNode[] = []
    const arriving: PersonNode[] = []
    const alive = new Set(next.people.map((x) => x.uid))
    for (const [uid, n] of nodes) {
      if (alive.has(uid)) continue
      n.el.remove()
      nodes.delete(uid)
    }
    for (const [i, v] of next.people.entries()) {
      let n = nodes.get(v.uid)
      if (!n) {
        n = create(v)
        nodes.set(v.uid, n)
        // Delante del primero de los que le siguen y ya están: no se mueve a nadie (perdería el foco).
        const after = next.people.slice(i + 1).map((x) => nodes.get(x.uid)?.el).find((x) => x?.parentNode === crowd)
        crowd.insertBefore(n.el, after ?? null)
      } else if (n.state !== v.state && (n.state === 'away' || v.state === 'away')) {
        moved.push(n)
        if (n.state === 'away') arriving.push(n)
      }
      n.state = v.state
      fill(n, v)
    }
    if (moved.length && !still) {
      settle()
      el.classList.add('is-moving')
      for (const n of arriving) n.el.classList.add('is-arriving')
      moveTimer = setTimeout(settle, MOVE_MS)
    }

    banner.replaceChildren(next.banner.train ? h('a', { href: routeHash('juegos') }, next.banner.text) : next.banner.text)
    count.textContent = next.count
    count.hidden = next.count === ''
    layout()
  }

  // Al cambiar el tamaño se recoloca sin animación.
  const resized = (): void => {
    if (`${el.clientWidth || window.innerWidth}x${el.clientHeight || 480}` === size) return
    settle()
    layout()
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null
  observer?.observe(el)

  return {
    el,
    update,
    anchor: (uid) => nodes.get(uid)?.el ?? null,
    destroy() {
      observer?.disconnect()
      settle()
      el.remove()
    },
  }
}
