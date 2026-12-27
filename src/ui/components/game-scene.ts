import type { GameId } from '../../core/contracts'

const SVG_NS = 'http://www.w3.org/2000/svg'
const INK = '#1b2028'

/** Suelo a cuadros en perspectiva (ajedrez): filas cada vez más altas hacia abajo. */
function chessFloor(): string {
  const rows = [150, 164, 186, 216, 252]
  const vx = 185
  const at = (i: number, y: number): number => vx + (i - 6) * 62 * ((y - 96) / 104)
  let d = ''
  for (let r = 0; r < rows.length - 1; r++) {
    for (let i = r % 2; i < 12; i += 2) {
      const [a, b] = [rows[r], rows[r + 1]]
      d += `M${at(i, a).toFixed(1)} ${a}L${at(i + 1, a).toFixed(1)} ${a}L${at(i + 1, b).toFixed(1)} ${b}L${at(i, b).toFixed(1)} ${b}z`
    }
  }
  return d
}

const net = (x0: number, x1: number, y0: number, y1: number, step: number): string => {
  let d = ''
  for (let x = x0 + step; x < x1; x += step) d += `M${x} ${y0}V${y1}`
  for (let y = y0 + step; y < y1; y += step) d += `M${x0} ${y}H${x1}`
  return d
}

/** Cuadros de la pancarta de meta. */
function flag(): string {
  let d = ''
  for (let r = 0; r < 2; r++) for (let i = r; i < 10; i += 2) d += `M${161 + i * 20} ${19 + r * 18}h20v18h-20z`
  return d
}

/**
 * Escenarios de 370 × 250 con el trazo de los avatares. A la izquierda queda libre
 * el sitio del personaje (los pies, en y ≈ 228).
 */
const SCENES: Partial<Record<GameId, string>> = {
  chess: `<path d="M0 0H370V250H0z" fill="#bcd3f7"/><path d="M0 150H370V250H0z" fill="#fff"/><path d="${chessFloor()}" fill="#2f6fd0"/><path d="M0 150H370" stroke="${INK}" stroke-width="4"/>
    <g stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"><path d="M232 190c0-34 34-44 37-73l-30 17c-15 9-33-2-26-21l26-46-2-31 28 17c48-2 71 36 66 80-3 26-17 35-17 57z" fill="#fff"/><path d="M265 53c48-2 71 36 66 80-3 26-17 35-17 57h-22c0-24 15-36 17-60 2-36-12-65-44-77z" fill="#ffcc1d"/><rect x="218" y="188" width="110" height="17" rx="7" fill="#fff"/><rect x="204" y="205" width="138" height="21" rx="7" fill="#ffcc1d"/></g><circle cx="258" cy="92" r="6" fill="${INK}"/>`,
  futsal: `<path d="M0 0H370V250H0z" fill="#8fd3f4"/><path d="M0 160H370V250H0z" fill="#3aa655"/><path d="M0 188H370V214H0z" fill="#48b863"/><path d="M0 160H370" stroke="${INK}" stroke-width="4"/>
    <path d="M182 58H352V176H182z" fill="#ffffff55"/><path d="${net(182, 352, 58, 176, 17)}" stroke="#fff" stroke-width="2.5"/><path d="M178 180V54H356V180" fill="none" stroke="${INK}" stroke-width="15" stroke-linejoin="round" stroke-linecap="round"/><path d="M178 180V54H356V180" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
    <ellipse cx="206" cy="226" rx="26" ry="5" fill="#13203f" opacity=".25"/><circle cx="206" cy="200" r="26" fill="#fff" stroke="${INK}" stroke-width="4.5"/><path d="M206 190l10 7-4 12h-12l-4-12zM206 174v16M216 197l15-5M212 209l9 13M200 209l-9 13M196 197l-15-5" fill="#1f9d57" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`,
  basketball: `<path d="M0 0H370V250H0z" fill="#8fd3f4"/><path d="M0 178H370V250H0z" fill="#e9a65c"/><path d="M0 206H370" stroke="#d58f43" stroke-width="3"/><path d="M0 178H370" stroke="${INK}" stroke-width="4"/>
    <g stroke="${INK}" stroke-width="5" stroke-linejoin="round"><path d="M322 60V215" stroke-width="12"/><rect x="232" y="22" width="112" height="78" rx="4" fill="#fff"/><rect x="266" y="50" width="44" height="34" fill="none" stroke="#c81e2b"/><path d="M262 104l7 42h38l7-42" fill="#ffffffaa" stroke-width="3"/><path d="M271 104l24 42M305 104l-24 42M266 124h44" fill="none" stroke-width="3"/><path d="M256 103h64" stroke="#c81e2b" stroke-width="9" stroke-linecap="round"/></g>
    <circle cx="198" cy="56" r="26" fill="#f5842b"/><g fill="none" stroke="${INK}" stroke-width="3.5"><circle cx="198" cy="56" r="26"/><path d="M198 30V82M172 56H224M179 38c12 9 12 27 0 36M217 38c-12 9-12 27 0 36"/></g>`,
  racing: `<path d="M0 0H370V250H0z" fill="#bfe3f7"/><path d="M0 150c60-26 120-22 180-8s130 10 190-10V180H0z" fill="#58b368"/><path d="M0 176H370V250H0z" fill="#525965"/><path d="M0 170H370V182H0z" fill="#fff"/><path d="M0 176H370" stroke="#d3202f" stroke-width="12" stroke-dasharray="26 26"/><path d="M0 182H370M0 170H370" stroke="${INK}" stroke-width="3"/>
    <g stroke="${INK}" stroke-width="4" stroke-linejoin="round"><path d="M172 24V170M350 24V170" stroke-width="8"/><rect x="160" y="18" width="202" height="38" fill="#fff"/></g><path d="${flag()}" fill="${INK}"/>
    <ellipse cx="258" cy="231" rx="104" ry="6" fill="#13203f" opacity=".3"/><g stroke="${INK}" stroke-width="5" stroke-linejoin="round"><path d="M164 164h26v34h-26z" fill="#ffcc1d"/><path d="M176 190l44-6 14-22h28l12 24 62 14 22 16v8H180z" fill="#e8323f"/><path d="M330 214h34v10h-34z" fill="#ffcc1d"/><circle cx="248" cy="162" r="15" fill="#fff"/><path d="M250 162h14" stroke-width="7"/><circle cx="202" cy="206" r="24" fill="#2b303b"/><circle cx="314" cy="208" r="22" fill="#2b303b"/></g><circle cx="202" cy="206" r="9" fill="#ffcc1d"/><circle cx="314" cy="208" r="8" fill="#ffcc1d"/>`,
  airhockey: `<path d="M0 0H370V250H0z" fill="#ffc9d2"/><path d="M0 190H370V250H0z" fill="#e88a9a"/><path d="M0 190H370" stroke="${INK}" stroke-width="4"/>
    <g stroke="${INK}" stroke-width="5" stroke-linejoin="round"><path d="M176 176v52M348 176v52" stroke-width="13"/><path d="M150 150H370V192H150z" fill="#2f6fd0"/><path d="M190 88H370V150H150z" fill="#fff"/></g><path d="M279 90L262 148M212 90L182 148" stroke="#d3202f" stroke-width="4"/><ellipse cx="271" cy="119" rx="34" ry="15" fill="none" stroke="#2f6fd0" stroke-width="4"/>
    <g stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"><path d="M294 104v9c0 8 14 13 31 13s31-5 31-13v-9z" fill="#c81e2b"/><ellipse cx="325" cy="104" rx="31" ry="12" fill="#f0525c"/><path d="M313 78v24c0 4 5 6 12 6s12-2 12-6V78z" fill="#c81e2b"/><ellipse cx="325" cy="77" rx="12" ry="6" fill="#ff8a90"/><path d="M208 126v6c0 5 8 8 18 8s18-3 18-8v-6z" fill="#e0a800"/><ellipse cx="226" cy="126" rx="18" ry="7" fill="#ffcc1d"/></g>`,
}

/** Escenario del juego para la pantalla Jugar (decorativo). */
export function gameScene(id: GameId): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 370 250')
  svg.setAttribute('class', 'jc-scene')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = SCENES[id] ?? '' // estático y propio
  return svg
}
