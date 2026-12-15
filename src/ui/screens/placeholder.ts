import { h, type Cleanup } from '../dom'

/** Pantalla provisional para las rutas que llegan en la Tarea 10. */
export function render(container: HTMLElement, params: { title: string; detail?: string }): Cleanup {
  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-placeholder' },
      h('h1', {}, params.title),
      params.detail ? h('p', { class: 'lede' }, params.detail) : null,
      h('p', {}, h('a', { href: '#/lobby', class: 'link' }, 'Volver al lobby')),
    ),
  )
  return () => {}
}
