import { h, type Cleanup } from '../dom'

/** Lobby provisional (Tarea 10). */
export function render(container: HTMLElement, params: { onSignOut: () => Promise<void> }): Cleanup {
  const out = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cerrar sesión')
  out.addEventListener('click', () => {
    out.disabled = true
    params.onSignOut().catch((err) => {
      console.error('no se pudo cerrar la sesión', err)
      out.disabled = false
    })
  })
  container.replaceChildren(
    h('main', { class: 'screen screen-placeholder' }, h('h1', {}, 'Lobby (próximamente)'), h('div', { class: 'row-actions' }, out)),
  )
  return () => {}
}
