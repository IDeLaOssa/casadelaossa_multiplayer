import { h } from '../dom'
import { routeHash, type Route } from '../router'

export type Section = 'grupo' | 'jugar' | 'clasificacion' | 'cromo'

const SVG_NS = 'http://www.w3.org/2000/svg'

const ITEMS: readonly { id: Section; label: string; icon: string }[] = [
  { id: 'grupo', label: 'Grupo', icon: '<path d="M3 3h8v10H3zM14 3h8v10h-8zM3 16h8v6H3zM14 16h8v6h-8z"/>' },
  { id: 'jugar', label: 'Jugar', icon: '<path d="M6 3l16 9.5L6 22z"/>' },
  { id: 'clasificacion', label: 'Clasificación', icon: '<path d="M2 13h6v9H2zM9.5 4h6v18h-6zM17 9h6v13h-6z"/>' },
  {
    id: 'cromo',
    label: 'Mi cromo',
    icon: '<path fill-rule="evenodd" d="M4 2h17v21H4zM12.5 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM6.5 19h12c0-7-12-7-12 0z"/>',
  },
]

/** Sección de la barra a la que pertenece una ruta; null en las que no están en la barra. */
export function sectionOf(r: Route, uid: string): Section | null {
  if (r.name === 'menu') return 'grupo'
  if (r.name === 'juegos' || r.name === 'entrenar') return 'jugar'
  if (r.name === 'rankings') return 'clasificacion'
  if (r.name === 'avatar') return 'cromo'
  if (r.name === 'profile' && r.params.uid === uid) return 'cromo'
  return null
}

/** Barra de secciones: fija abajo en el móvil, dentro de la cabecera en escritorio. */
export function sectionNav(uid: string, active: Section | null): HTMLElement {
  const href: Record<Section, string> = {
    grupo: routeHash('menu'),
    jugar: routeHash('juegos'),
    clasificacion: routeHash('rankings'),
    cromo: routeHash('profile', { uid }),
  }
  return h(
    'nav',
    { class: 'section-nav', 'aria-label': 'Secciones' },
    ...ITEMS.map((it) => {
      const svg = document.createElementNS(SVG_NS, 'svg')
      svg.setAttribute('viewBox', '0 0 25 25')
      svg.setAttribute('width', '24')
      svg.setAttribute('height', '24')
      svg.setAttribute('fill', 'currentColor')
      svg.setAttribute('aria-hidden', 'true')
      svg.innerHTML = it.icon // estático y propio
      return h('a', { href: href[it.id], 'data-section': it.id, 'aria-current': it.id === active ? 'page' : null }, svg, it.label)
    }),
  )
}
