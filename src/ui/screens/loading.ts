import { h, type Cleanup } from '../dom'

export function render(container: HTMLElement, params: { text?: string } = {}): Cleanup {
  container.replaceChildren(
    h('main', { class: 'screen screen-loading', 'aria-busy': 'true' }, h('p', { class: 'loading', role: 'status' }, params.text ?? 'Cargando…')),
  )
  return () => {}
}
