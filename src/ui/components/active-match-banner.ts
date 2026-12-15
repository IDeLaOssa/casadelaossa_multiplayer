import { watchActiveMatches } from '../../core/matches'
import { h } from '../dom'
import { routeHash, type Route } from '../router'

export type BannerHandle = { setRoute(r: Route): void; destroy(): void }

/**
 * Aviso en vivo, en cualquier pantalla: "Tienes una partida en curso" con
 * enlace, mientras haya una partida activa sin mi reporte y no esté en ella.
 */
export function mountActiveMatchBanner(host: HTMLElement, before: Node | null, uid: string): BannerHandle {
  const link = h('a', { class: 'btn btn-primary btn-small' }, 'Volver a la partida')
  const bar = h('div', { class: 'banner banner-active-match', role: 'status', hidden: true }, h('span', {}, 'Tienes una partida en curso.'), link)
  host.insertBefore(bar, before)
  let active: string | null = null
  let route: Route | null = null

  const paint = (): void => {
    const inIt = !!active && route?.name === 'match' && route.params.id === active
    bar.hidden = !active || inIt
    if (active) link.setAttribute('href', routeHash('match', { id: active }))
  }
  const unwatch = watchActiveMatches(uid, (list) => {
    active = list[0]?.id ?? null
    paint()
  })
  return {
    setRoute(r) {
      route = r
      paint()
    },
    destroy() {
      unwatch()
      bar.remove()
    },
  }
}
