import { h } from '../dom'

/** Botón amarillo «‹ GRUPO» de la cabecera: vuelve a la pantalla del grupo. */
export function backToMenu(): HTMLAnchorElement {
  return h('a', { class: 'btn-back', href: '#/menu' }, '‹ GRUPO')
}
