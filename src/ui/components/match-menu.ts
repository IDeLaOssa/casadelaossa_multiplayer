import { h } from '../dom'

export type MatchMenu = {
  /** La esquina de arriba a la derecha: hueco para otros botones, el del menú y su panel. */
  el: HTMLElement
  /** Hueco a la izquierda del botón de menú (las reacciones). */
  slot: HTMLElement
  destroy(): void
}

/**
 * Menú de la partida a pantalla completa: un botón redondo que abre un panel con el nombre del
 * juego y «Abandonar» (`leave`, que conserva su escucha). Se cierra al tocar fuera o con Escape.
 */
export function createMatchMenu(p: { title: string; leave: HTMLElement; label?: string }): MatchMenu {
  const slot = h('div', { class: 'match-corner-slot' })
  const toggle = h(
    'button',
    { class: 'match-menu-btn', type: 'button', 'aria-label': p.label ?? 'Menú de la partida', 'aria-expanded': 'false' },
    '⋮',
  )
  const panel = h('div', { class: 'match-menu', hidden: true }, h('p', { class: 'match-menu-title' }, p.title), p.leave)
  const el = h('div', { class: 'match-corner' }, slot, toggle, panel)

  const setOpen = (open: boolean): void => {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }
  const onToggle = (e: MouseEvent): void => {
    setOpen(Boolean(panel.hidden))
    // Tocado o clicado (no con el teclado): sin el foco, para que Espacio siga siendo chutar.
    if (e.detail > 0) toggle.blur()
  }
  const onLeave = (): void => setOpen(false)
  // En captura: los mandos del juego cortan la propagación de sus toques.
  const onOutside = (e: Event): void => {
    if (!panel.hidden && !el.contains(e.target as Node)) setOpen(false)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') setOpen(false)
  }
  toggle.addEventListener('click', onToggle)
  p.leave.addEventListener('click', onLeave)
  document.addEventListener('pointerdown', onOutside, true)
  document.addEventListener('keydown', onKey)

  return {
    el,
    slot,
    destroy() {
      toggle.removeEventListener('click', onToggle)
      p.leave.removeEventListener('click', onLeave)
      document.removeEventListener('pointerdown', onOutside, true)
      document.removeEventListener('keydown', onKey)
      el.remove()
    },
  }
}
