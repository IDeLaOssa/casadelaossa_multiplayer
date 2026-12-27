// Quién manda: brazalete de capitán, copa del torneo y llama de racha, más la
// silueta de quien aún no tiene avatar.

import { trophyIcon } from '../components/game-icon'
import { h } from '../dom'

const SVG_NS = 'http://www.w3.org/2000/svg'

function svg(markup: string, viewBox = '0 0 100 100'): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg')
  el.setAttribute('viewBox', viewBox)
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = markup // estático y propio
  return el
}

const CAPTAIN =
  '<rect x="6" y="18" width="88" height="64" rx="12" fill="#ffcc1d" stroke="#1b2028" stroke-width="9"/><path d="M64 39c-4-5-9-7-15-7-10 0-17 7-17 18s7 18 17 18c6 0 11-2 15-7" fill="none" stroke="#1b2028" stroke-width="10" stroke-linecap="round"/>'
const FLAME =
  '<path d="M53 5c3 19 31 28 31 57 0 20-15 33-34 33S16 82 16 63c0-14 8-22 15-29 1 9 5 14 11 15-5-18 0-33 11-44z" fill="#f5842b" stroke="#1b2028" stroke-width="6" stroke-linejoin="round"/>'
const SILHOUETTE =
  '<g fill="#8b9bb8" stroke="#1b2028" stroke-width="2.5" stroke-linejoin="round"><path d="M31 93c0-28 5-46 19-46s19 18 19 46z"/><circle cx="50" cy="28" r="21"/></g>'

export type Badges = { captain: boolean; champion: boolean; streak: number | null }

/** Texto para lector de pantalla y título de cada insignia. */
function badge(cls: string, label: string, ...children: (Node | string)[]): HTMLElement {
  return h('span', { class: `badge ${cls}`, title: label }, ...children, h('span', { class: 'sr-only' }, `, ${label}`))
}

export function badgeList(b: Badges): HTMLElement[] {
  const out: HTMLElement[] = []
  if (b.captain) out.push(badge('badge-captain', 'capitán: n.º 1 del grupo', svg(CAPTAIN)))
  if (b.champion) out.push(badge('badge-cup', 'ganó el último torneo', trophyIcon(24)))
  if (b.streak) {
    out.push(badge('badge-streak', `racha de ${b.streak} victorias`, svg(FLAME), h('span', { class: 'badge-n', 'aria-hidden': 'true' }, String(b.streak))))
  }
  return out
}

export function silhouette(): HTMLElement {
  return h('span', { class: 'silhouette', 'aria-hidden': 'true' }, svg(SILHOUETTE), h('span', { class: 'silhouette-q' }, '?'))
}
