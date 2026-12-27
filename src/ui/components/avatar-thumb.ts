import type { PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { drawAvatar } from '../../shared/avatar/draw'
import { prepareCanvas } from '../avatar-canvas'
import { h } from '../dom'

/** Busto del avatar (cabeza y hombros) en un círculo; inicial si aún no tiene avatar. */
export function avatarThumb(user: Pick<UserDoc, 'name' | 'avatar'>, size = 40): HTMLElement {
  const box = h('span', { class: 'thumb', style: `--s:${size}px`, 'aria-hidden': 'true' })
  if (user.avatar) {
    const canvas = document.createElement('canvas')
    const ctx = prepareCanvas(canvas, size, size)
    if (ctx) {
      const scale = 1.8
      drawAvatar(ctx, user.avatar, (-(scale - 1) / 2) * size, size * 0.06, size * scale, {})
    }
    box.append(canvas)
  } else {
    box.classList.add('thumb-initial')
    box.textContent = (user.name.trim()[0] ?? '?').toUpperCase()
  }
  return box
}

export const STATE_LABEL: Record<PresenceState, string> = {
  online: 'Conectado',
  playing: 'Jugando',
  offline: 'Desconectado',
}

export function statusDot(state: PresenceState): HTMLElement {
  return h('span', { class: `dot dot-${state}`, title: STATE_LABEL[state], 'aria-hidden': 'true' })
}
