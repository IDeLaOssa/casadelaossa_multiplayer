import { h, type Cleanup } from '../dom'

/**
 * No se pudo leer la lista de acceso por un motivo que no es de permisos (red,
 * servicio caído…). No se cierra la sesión: "Reintentar" vuelve a comprobarlo.
 */
export function render(
  container: HTMLElement,
  params: { message: string; onRetry?: () => void; onSignOut?: () => void },
): Cleanup {
  const retry = h('button', { class: 'btn-amber', type: 'button' }, 'Reintentar')
  retry.addEventListener('click', () => (params.onRetry ? params.onRetry() : window.location.reload()))
  const signOut = params.onSignOut
    ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => params.onSignOut?.() }, 'Cerrar sesión')
    : null
  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-notice pitch' },
      h(
        'div',
        { class: 'notice-card board' },
        h('h1', {}, 'No hemos podido comprobar tu acceso'),
        h('p', { class: 'lede' }, 'Puede ser la conexión o un fallo momentáneo de Firebase. Vuelve a intentarlo en unos segundos.'),
        params.message ? h('p', { class: 'error-detail' }, params.message) : null,
        h('div', { class: 'row-actions' }, retry, signOut),
      ),
    ),
  )
  retry.focus()
  return () => {}
}
