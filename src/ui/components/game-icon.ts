import type { GameId } from '../../core/contracts'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Dibujos de cada juego (100 × 100) a color, con el mismo trazo grueso que los avatares. */
const ICONS: Partial<Record<GameId, string>> = {
  chess:
    '<ellipse cx="50" cy="91" rx="32" ry="5" fill="#13203f" opacity=".22"/><g stroke="#1b2028" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"><path d="M33 72c0-14 15-18 16-30l-13 7c-6 4-14-1-11-9l11-19-1-13 12 7c20-1 30 15 28 33-1 11-7 15-7 24z" fill="#fff"/><path d="M47 15c20-1 30 15 28 33-1 11-7 15-7 24h-9c0-10 6-15 7-25 1-15-5-27-19-32z" fill="#2f6fd0"/><rect x="28" y="70" width="46" height="9" rx="4" fill="#fff"/><rect x="21" y="79" width="60" height="12" rx="4" fill="#ffcc1d"/></g><circle cx="45" cy="31" r="3.6" fill="#1b2028"/>',
  futsal:
    '<ellipse cx="50" cy="91" rx="32" ry="5" fill="#13203f" opacity=".22"/><clipPath id="CLIP"><circle cx="50" cy="51" r="37"/></clipPath><circle cx="50" cy="51" r="37" fill="#fff"/><g clip-path="url(#CLIP)" stroke="#1b2028" stroke-width="4" stroke-linejoin="round"><path d="M50 38L50 24M62.4 47L75.7 42.7M57.6 61.5L65.9 72.8M42.4 61.5L34.1 72.8M37.6 47L24.3 42.7"/><polygon points="50.0,37.0 63.3,46.7 58.2,62.3 41.8,62.3 36.7,46.7" fill="#1f9d57"/><polygon points="50.0,26.0 36.7,16.3 41.8,0.7 58.2,0.7 63.3,16.3" fill="#1f9d57"/><polygon points="73.8,43.3 78.9,27.6 95.3,27.6 100.4,43.3 87.1,52.9" fill="#1f9d57"/><polygon points="64.7,71.2 81.2,71.2 86.2,86.9 72.9,96.6 59.6,86.9" fill="#1f9d57"/><polygon points="35.3,71.2 40.4,86.9 27.1,96.6 13.8,86.9 18.8,71.2" fill="#1f9d57"/><polygon points="26.2,43.3 12.9,52.9 -0.4,43.3 4.7,27.6 21.1,27.6" fill="#1f9d57"/></g><circle cx="50" cy="51" r="37" fill="none" stroke="#1b2028" stroke-width="4.5"/>',
  basketball:
    '<ellipse cx="50" cy="91" rx="32" ry="5" fill="#13203f" opacity=".22"/><circle cx="50" cy="51" r="37" fill="#f5842b"/><path d="M22 30a37 37 0 0 1 24-16" stroke="#ffc08a" stroke-width="6" fill="none" stroke-linecap="round" transform="translate(5 7)"/><g fill="none" stroke="#1b2028" stroke-width="4.5"><circle cx="50" cy="51" r="37"/><path d="M50 14V88M13 51H87M23 26c17 13 17 37 0 50M77 26c-17 13-17 37 0 50"/></g>',
  racing:
    '<g transform="rotate(32 50 50)"><g stroke="#1b2028" stroke-width="4" stroke-linejoin="round"><g fill="#2b303b"><rect x="22" y="20" width="14" height="20" rx="4"/><rect x="64" y="20" width="14" height="20" rx="4"/><rect x="19" y="62" width="16" height="23" rx="4"/><rect x="65" y="62" width="16" height="23" rx="4"/></g><path d="M36 30H64M35 73H65" fill="none"/><rect x="26" y="6" width="48" height="10" rx="3" fill="#ffcc1d"/><path d="M45 12h10l4 28 9 8v22l-9 14H41l-9-14V48l9-8z" fill="#e8323f"/><rect x="27" y="84" width="46" height="11" rx="3" fill="#ffcc1d"/><circle cx="50" cy="55" r="8.5" fill="#fff"/></g><path d="M44 53h12" stroke="#1b2028" stroke-width="5"/></g>',
  airhockey:
    '<ellipse cx="50" cy="91" rx="40" ry="5" fill="#13203f" opacity=".22"/><g stroke="#1b2028" stroke-width="4.5" stroke-linejoin="round"><path d="M12 56v14c0 9 14 16 32 16s32-7 32-16V56z" fill="#c81e2b"/><ellipse cx="44" cy="56" rx="32" ry="15" fill="#f0525c"/><path d="M31 27v27c0 4 6 7 13 7s13-3 13-7V27z" fill="#c81e2b"/><ellipse cx="44" cy="25" rx="13" ry="8" fill="#ff8a90"/><path d="M58 78v6c0 5 8 9 18 9s18-4 18-9v-6z" fill="#e0a800"/><ellipse cx="76" cy="78" rx="18" ry="8" fill="#ffcc1d"/></g>',
}

const TROPHY =
  '<ellipse cx="50" cy="91" rx="24" ry="5" fill="#13203f" opacity=".22"/><g stroke="#1b2028" stroke-width="4.5" stroke-linejoin="round"><path d="M28 22H14c0 18 6 26 19 28M72 22h14c0 18-6 26-19 28" fill="none"/><path d="M28 12h44v24c0 16-9 26-22 26S28 52 28 36z" fill="#ffcc1d"/><path d="M45 61h10v14H45z" fill="#f7a823"/><rect x="31" y="75" width="38" height="14" rx="3" fill="#2f6fd0"/></g>'

let clips = 0

function draw(markup: string, size: number, cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', cls)
  // Marcado estático y propio (no hay datos del usuario). El recorte necesita un id único por dibujo.
  svg.innerHTML = markup.replaceAll('CLIP', `gi-clip-${++clips}`)
  return svg
}

export function gameIcon(id: GameId, size = 56): SVGSVGElement {
  return draw(ICONS[id] ?? '', size, 'game-icon')
}

/** Copa: torneo, campeón vigente y clasificación global. */
export function trophyIcon(size = 40): SVGSVGElement {
  return draw(TROPHY, size, 'trophy-icon')
}
