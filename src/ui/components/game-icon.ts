import type { GameId } from '../../core/contracts'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Pictogramas planos de cada juego (64 × 64), en tinta clara sobre el color de la tarjeta. */
const ICONS: Record<GameId, string> = {
  chess:
    '<path d="M22 52h22l-2-6H24z M25 46h16c0-8-3-12-3-16 3-1 6-4 5-9-1-6-7-10-14-9l-2-3-2 4c-4 2-6 6-6 10l6-1c-2 4-6 6-6 10 3 2 6 1 9-1 2 3-3 8-3 15z" fill="currentColor"/>',
  futsal:
    '<circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" stroke-width="4"/><path d="M32 22l8 6-3 10H27l-3-10z" fill="currentColor"/><path d="M32 14v8M40 28l9-3M37 38l5 8M27 38l-5 8M24 28l-9-3" stroke="currentColor" stroke-width="3"/>',
  basketball:
    '<circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" stroke-width="4"/><path d="M14 32h36M32 14v36M19 19c7 6 7 20 0 26M45 19c-7 6-7 20 0 26" fill="none" stroke="currentColor" stroke-width="3"/>',
  racing:
    '<path d="M12 38l4-10c1-3 3-4 6-4h20c3 0 5 1 6 4l4 10v6H12z" fill="currentColor"/><circle cx="21" cy="45" r="5" fill="#1b2028" stroke="currentColor" stroke-width="3"/><circle cx="43" cy="45" r="5" fill="#1b2028" stroke="currentColor" stroke-width="3"/><path d="M20 30h24" stroke="#1b2028" stroke-width="3"/>',
  airhockey:
    '<ellipse cx="24" cy="40" rx="12" ry="5" fill="currentColor"/><circle cx="42" cy="24" r="9" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="42" cy="24" r="3" fill="currentColor"/><path d="M8 52h48" stroke="currentColor" stroke-width="3"/>',
  billiards:
    '<circle cx="32" cy="32" r="18" fill="currentColor"/><circle cx="32" cy="29" r="8" fill="#1b2028"/><text x="32" y="33.5" text-anchor="middle" font-size="12" font-weight="900" fill="currentColor" font-family="sans-serif">8</text>',
  cardsoccer:
    '<rect x="14" y="16" width="22" height="32" rx="3" transform="rotate(-12 25 32)" fill="none" stroke="currentColor" stroke-width="3"/><rect x="28" y="14" width="22" height="32" rx="3" transform="rotate(10 39 30)" fill="currentColor"/><circle cx="39" cy="30" r="5" fill="#1b2028"/>',
}

export function gameIcon(id: GameId, size = 56): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 64 64')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'game-icon')
  // Marcado estático y propio (no hay datos del usuario).
  svg.innerHTML = ICONS[id]
  return svg
}
