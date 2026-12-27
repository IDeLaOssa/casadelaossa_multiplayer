import type { PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { avatarCanvas } from '../avatar-canvas'
import { h } from '../dom'
import { routeHash } from '../router'
import { silhouette } from '../group/badges'
import { trophyIcon } from './game-icon'

/** Fondos de los cromos; se reparten por posición para que no se repitan seguidos. */
const TINTS = ['#8fd3f4', '#ffb3c1', '#b8e986', '#f7b267', '#cdb8f5'] as const
export const stickerTint = (i: number): string => TINTS[i % TINTS.length]

export type StickerParams = {
  user: UserDoc
  /** Nombre corto que se ve en el cromo. */
  name: string
  elo: number | null
  state: PresenceState
  tint: string
  /** Es mi cromo: grande y enlaza a mi perfil. */
  me?: boolean
  /** Brillante: n.º 1 del global. */
  foil?: boolean
  champion?: boolean
  /** Con una partida a medias no se puede retar. */
  busyTitle?: string | null
  onChallenge?: () => void
  /** En Jugar el cromo no reta: se elige como rival (y esto dice si es el elegido). */
  picked?: boolean
  /** En Grupo: cualquier cromo que no sea el mío abre su ficha (y quien no está sale apagado). */
  onOpen?: () => void
  /** Brazalete y racha (Grupo). */
  badges?: HTMLElement[]
}

/**
 * Cromo de una persona. Conectada y libre: botón que la reta. Jugando: enlace a
 * su perfil con la banda. Desconectada: hueco del álbum con su dorsal.
 */
export function sticker(p: StickerParams): HTMLElement {
  const { user, state } = p
  const number = user.avatar ? String(user.avatar.number) : '?'
  const href = routeHash('profile', { uid: user.uid })
  const won = p.champion ? h('span', { class: 'sr-only' }, ', ganó el último torneo') : null

  if (!p.me && state === 'offline' && !p.onOpen) {
    return h(
      'a',
      { class: 'sticker is-offline', href, title: user.name },
      h('span', { class: 'sticker-slot', 'aria-hidden': 'true' }, number),
      h('span', { class: 'sticker-name' }, p.name),
      h('span', { class: 'sticker-state' }, 'No está'),
      won,
    )
  }

  const cls = ['sticker', `is-${state}`, p.me && 'sticker-me', p.foil && 'is-foil'].filter(Boolean).join(' ')
  const inside = [
    h(
      'span',
      { class: 'sticker-pic', 'aria-hidden': 'true' },
      user.avatar ? avatarCanvas(user.avatar, p.me ? 240 : 120) : p.onOpen || p.badges ? silhouette() : h('span', { class: 'sticker-slot' }, number),
    ),
    h('span', { class: 'sticker-number', 'aria-hidden': 'true' }, number),
    p.champion ? h('span', { class: 'sticker-cup' }, trophyIcon(p.me ? 34 : 24)) : null,
    h('span', { class: 'sticker-foot' }, h('span', { class: 'sticker-name' }, p.name), h('span', { class: 'sticker-elo' }, String(p.elo ?? '—'))),
    !p.me && state === 'playing' ? h('span', { class: 'sticker-band' }, 'Jugando') : null,
    p.onOpen && !p.me && state === 'offline' ? h('span', { class: 'sticker-away' }, 'No está') : null,
    p.badges?.length ? h('span', { class: 'sticker-badges' }, ...p.badges) : null,
    won,
  ]
  const style = `--tint:${p.tint}`
  if (p.onOpen && !p.me) {
    const open = h('button', { class: cls, type: 'button', style, title: user.name, 'aria-haspopup': 'dialog' }, ...inside)
    open.addEventListener('click', p.onOpen)
    return open
  }
  if (p.me || state !== 'online') return h('a', { class: cls, href, style, title: p.me ? null : user.name }, ...inside)

  const btn = h(
    'button',
    { class: cls, type: 'button', style, 'aria-label': p.picked === undefined ? `Retar a ${user.name}` : user.name, 'aria-pressed': p.picked === undefined ? null : String(p.picked), disabled: !!p.busyTitle, title: p.busyTitle ?? user.name },
    ...inside,
  )
  btn.addEventListener('click', () => p.onChallenge?.())
  return btn
}

/** Nombre de pila; si dos personas lo comparten, con la inicial del apellido. */
export function shortNames(users: Pick<UserDoc, 'uid' | 'name'>[]): Map<string, string> {
  const parts = users.map((u) => ({ uid: u.uid, words: u.name.trim().split(/\s+/) }))
  return new Map(
    parts.map(({ uid, words }) => {
      const twin = parts.some((o) => o.uid !== uid && o.words[0].toLowerCase() === words[0].toLowerCase())
      return [uid, twin && words[1] ? `${words[0]} ${words[1][0]}.` : words[0]]
    }),
  )
}

/** Copa pequeña junto al nombre de quien ganó el último torneo. */
export function championCup(size = 20): HTMLElement {
  return h('span', { class: 'cup-mark' }, trophyIcon(size), h('span', { class: 'sr-only' }, ', ganó el último torneo'))
}
