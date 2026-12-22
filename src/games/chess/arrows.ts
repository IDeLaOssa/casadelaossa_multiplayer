import type { Square } from 'chess.js'
import type { Color } from './logic'

/** Marca dibujada por el jugador con el botón derecho: flecha entre casillas o círculo en una. */
export type Mark = { kind: 'arrow'; from: Square; to: Square } | { kind: 'circle'; sq: Square }

const igual = (a: Mark, b: Mark): boolean =>
  a.kind === 'arrow'
    ? b.kind === 'arrow' && a.from === b.from && a.to === b.to
    : b.kind === 'circle' && a.sq === b.sq

/** Añade la marca si no estaba; si ya estaba, la quita. No modifica la lista original. */
export function toggleMark(marks: Mark[], m: Mark): Mark[] {
  return marks.some((x) => igual(x, m)) ? marks.filter((x) => !igual(x, m)) : [...marks, m]
}

const NS = 'http://www.w3.org/2000/svg'
const FILES = 'abcdefgh'
const COLOR_FLECHA = 'rgba(255, 140, 0, 0.8)'
const COLOR_CIRCULO = 'rgba(220, 40, 40, 0.85)'

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}

/**
 * Capa SVG sobre el tablero (viewBox 8×8, una unidad por casilla) que pinta las
 * marcas. No recibe eventos de puntero: los gestos los recoge el tablero.
 */
export function createArrowLayer(boardEl: HTMLElement, orientation: Color, color: string = COLOR_FLECHA): {
  set(marks: Mark[]): void
  el: SVGSVGElement
  destroy(): void
} {
  const el = svg('svg', { viewBox: '0 0 8 8', class: 'chess-arrows', 'aria-hidden': 'true', focusable: 'false' })
  el.style.pointerEvents = 'none'
  boardEl.append(el)

  /** Centro de la casilla en el viewBox, según la orientación. */
  const centro = (sq: Square): [number, number] => {
    const f = FILES.indexOf(sq[0]!)
    const r = Number(sq[1])
    return orientation === 'white' ? [f + 0.5, 8 - r + 0.5] : [7 - f + 0.5, r - 1 + 0.5]
  }

  function flecha(from: Square, to: Square): SVGElement {
    const [x1, y1] = centro(from)
    const [x2, y2] = centro(to)
    const len = Math.hypot(x2 - x1, y2 - y1)
    const dx = (x2 - x1) / len
    const dy = (y2 - y1) / len
    const punta = 0.42
    // el trazo termina donde empieza la punta
    const ex = x2 - dx * punta
    const ey = y2 - dy * punta
    const g = svg('g', { class: 'chess-arrow', 'data-from': from, 'data-to': to, fill: color, stroke: 'none' })
    g.append(
      svg('line', { x1, y1, x2: ex, y2: ey, stroke: color, 'stroke-width': 0.17, 'stroke-linecap': 'round' }),
      svg('polygon', {
        points: [
          [x2, y2],
          [ex - dy * 0.24, ey + dx * 0.24],
          [ex + dy * 0.24, ey - dx * 0.24],
        ].map((p) => p.join(',')).join(' '),
      }),
    )
    return g
  }

  return {
    el,
    set(marks) {
      el.replaceChildren()
      for (const m of marks) {
        if (m.kind === 'circle') {
          const [cx, cy] = centro(m.sq)
          el.append(svg('circle', {
            class: 'chess-circle', 'data-sq': m.sq, cx, cy, r: 0.44,
            fill: 'none', stroke: COLOR_CIRCULO, 'stroke-width': 0.08,
          }))
        } else if (m.from !== m.to) {
          el.append(flecha(m.from, m.to))
        }
      }
    },
    destroy() {
      el.remove()
    },
  }
}
