/**
 * Solo para los bancos de pruebas (`?partida`): la cabecera de la app y la pantalla de partida a
 * pantalla completa, con las mismas clases y componentes que screens/match.ts.
 */
import { createMatchMenu } from './components/match-menu'
import { mountReactionsBar } from './components/reactions-bar'
import { h } from './dom'

/** Monta el marco en `app` y deja el escenario en `#host`; el rival juega en `#guest`, oculto. */
export function mountDevMatch(app: HTMLElement, title: string, { reactions = true } = {}): void {
  document.body.classList.add('dev-match')
  const leave = h('button', { class: 'btn btn-ghost btn-small btn-leave', type: 'button' }, 'Abandonar')
  const menu = createMatchMenu({ title, leave })
  const anchors = {
    me: h('div', { class: 'match-anchor match-me', 'aria-hidden': 'true' }),
    opp: h('div', { class: 'match-anchor match-opponent', 'aria-hidden': 'true' }),
  }
  const main = h('main', { class: 'screen screen-match is-immersive' }, h('div', { class: 'match-stage', id: 'host' }), menu.el, anchors.me, anchors.opp)
  app.replaceChildren(
    h('header', { class: 'app-header' }, h('span', { class: 'brand' }, 'Casa de la Ossa')),
    h('div', { class: 'app-outlet' }, main),
    h('div', { class: 'dev-hidden', 'aria-hidden': 'true' }, h('div', { id: 'guest' })),
    h('ol', { id: 'log', hidden: true }),
    h('button', { id: 'restart', type: 'button', hidden: true }, 'Otra vez'),
  )
  if (!reactions) return // los juegos por turnos no las tienen
  // Reacciones de mentira: mi elección sale en mi burbuja y el rival la repite.
  let emit: (from: 'me' | 'opponent', i: number) => void = () => {}
  mountReactionsBar({
    host: menu.slot,
    anchors,
    reactions: {
      send(i) {
        emit('me', i)
        emit('opponent', i)
        return true
      },
      on(cb) {
        emit = cb
        return () => (emit = () => {})
      },
    },
  })
}
