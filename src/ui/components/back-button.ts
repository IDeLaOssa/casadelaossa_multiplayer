import { h } from '../dom'

/** Botón amarillo «‹ MENÚ» de la cabecera: vuelve al menú principal. */
export function backToMenu(): HTMLAnchorElement {
  return h('a', { class: 'btn-back', href: '#/menu' }, '‹ MENÚ')
}
