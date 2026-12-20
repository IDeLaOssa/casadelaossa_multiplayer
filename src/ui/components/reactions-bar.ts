import { REACTIONS, type Reactions } from '../../core/reactions'
import { h } from '../dom'
import { prefersReducedMotion } from '../motion'

export const BUBBLE_MS = 1500
export const MUTED_KEY = 'emoji-muted'

const isMuted = (): boolean => {
  try {
    return localStorage.getItem(MUTED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Botón 😀 + selector en `host`, y burbujas sobre las tarjetas de los jugadores (`anchors`).
 * Las burbujas son DOM con pointer-events: none y viven dentro de la tarjeta: no tapan el juego.
 */
export function mountReactionsBar(p: {
  host: HTMLElement
  reactions: Reactions
  anchors: { me: HTMLElement; opp: HTMLElement }
  /** Nombres para la burbuja de reserva (cuando la tarjeta no se ve, p. ej. en apaisado). */
  names?: { me: string; opp: string }
}): () => void {
  let muted = isMuted()
  let open = false
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const toggle = h('button', { class: 'btn btn-ghost btn-small reactions-toggle', type: 'button', 'aria-label': 'Reacciones', 'aria-expanded': 'false' }, '😀')
  const picker = h('div', { class: 'reactions-picker', role: 'group', 'aria-label': 'Elegir reacción', hidden: true })
  const muteBtn = h('button', { class: 'btn btn-ghost btn-small reactions-mute', type: 'button' })
  const paintMute = (): void => {
    muteBtn.textContent = muted ? 'Activar emojis' : 'Silenciar emojis'
    muteBtn.setAttribute('aria-pressed', String(muted))
  }
  paintMute()

  const setOpen = (v: boolean): void => {
    open = v
    picker.hidden = !v
    toggle.setAttribute('aria-expanded', String(v))
  }

  const emojiButtons = REACTIONS.map((e, i) =>
    h('button', { class: 'reaction-btn', type: 'button', 'aria-label': `Reaccionar ${e}`, 'data-i': i }, e),
  )
  const onPick = (i: number): void => {
    p.reactions.send(i)
    setOpen(false)
  }
  const pickHandlers = emojiButtons.map((b, i) => {
    const fn = (): void => onPick(i)
    b.addEventListener('click', fn)
    return fn
  })
  picker.append(...emojiButtons, muteBtn)
  p.host.append(toggle, picker)

  const onToggle = (): void => setOpen(!open)
  const onMute = (): void => {
    muted = !muted
    try {
      if (muted) localStorage.setItem(MUTED_KEY, '1')
      else localStorage.removeItem(MUTED_KEY)
    } catch {
      /* sin almacenamiento: vale solo para esta partida */
    }
    paintMute()
  }
  toggle.addEventListener('click', onToggle)
  muteBtn.addEventListener('click', onMute)

  const bubble = (anchor: HTMLElement, i: number, who: 'me' | 'opp'): void => {
    // Sin caja (display: none, p. ej. apaisado): la burbuja saldría invisible; va a la fila VS con el nombre.
    const visible = anchor.getClientRects().length > 0
    const el = visible
      ? h('span', { class: `reaction-bubble${prefersReducedMotion() ? '' : ' reaction-bubble-anim'}`, 'aria-hidden': 'true' }, REACTIONS[i]!)
      : h(
          'span',
          { class: `reaction-bubble reaction-bubble-fallback${prefersReducedMotion() ? '' : ' reaction-bubble-fade'}`, 'aria-hidden': 'true' },
          `${p.names?.[who] ?? (who === 'me' ? 'Tú' : 'Rival')} ${REACTIONS[i]!}`,
        )
    ;(visible ? anchor : p.host).append(el)
    const t = setTimeout(() => {
      timers.delete(t)
      el.remove()
    }, BUBBLE_MS)
    timers.add(t)
  }

  const un = p.reactions.on((from, i) => {
    if (i < 0 || i >= REACTIONS.length) return
    if (from === 'opponent') {
      if (muted) return
      bubble(p.anchors.opp, i, 'opp')
    } else bubble(p.anchors.me, i, 'me')
  })

  return () => {
    un()
    for (const t of timers) clearTimeout(t)
    timers.clear()
    toggle.removeEventListener('click', onToggle)
    muteBtn.removeEventListener('click', onMute)
    emojiButtons.forEach((b, i) => b.removeEventListener('click', pickHandlers[i]!))
    for (const a of [p.anchors.me, p.anchors.opp, p.host]) a.querySelectorAll('.reaction-bubble').forEach((e) => e.remove())
    toggle.remove()
    picker.remove()
  }
}
