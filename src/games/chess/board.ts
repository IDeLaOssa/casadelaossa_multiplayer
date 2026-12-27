import type { Color as PieceColor, PieceSymbol, Square } from 'chess.js'
import { createArrowLayer, toggleMark, type Mark } from './arrows'
import type { Color } from './logic'

export type BoardPiece = { type: PieceSymbol; color: PieceColor } | null

export type BoardView = {
  /** `chess.board()`: filas de la 8 a la 1, columnas de la a a la h. */
  pieces: BoardPiece[][]
  selected: Square | null
  targets: Square[]
  lastMove: { from: Square; to: Square } | null
  check: Square | null
  /** Jugada preparada para cuando me toque. */
  premove?: { from: Square; to: Square } | null
  /** Casillas con pieza que se pueden coger (arrastrar). */
  draggable: (sq: Square) => boolean
}

export type BoardHandlers = {
  onSquareClick(sq: Square): void
  /** Empieza un arrastre (selecciona la pieza). */
  onDragStart(sq: Square): void
  onDrop(from: Square, to: Square | null): void
}

export type Board = {
  el: HTMLElement
  render(v: BoardView): void
  /** Borra las flechas y círculos dibujados con el botón derecho. */
  clearMarks(): void
  destroy(): void
}

const FILES = 'abcdefgh'
const GLYPH: Record<PieceSymbol, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
const NAME: Record<PieceSymbol, [string, 'm' | 'f']> = {
  k: ['rey', 'm'], q: ['dama', 'f'], r: ['torre', 'f'], b: ['alfil', 'm'], n: ['caballo', 'm'], p: ['peón', 'm'],
}

/** Nombre en español de una pieza: "dama blanca", "peón negro". */
export function pieceName(type: PieceSymbol, color: PieceColor): string {
  const [n, g] = NAME[type]
  const adj = color === 'w' ? (g === 'f' ? 'blanca' : 'blanco') : g === 'f' ? 'negra' : 'negro'
  return `${n} ${adj}`
}

/** Carácter de pieza en modo texto (U+FE0E evita el emoji en móviles). */
export const glyph = (type: PieceSymbol) => `${GLYPH[type]}︎`

const DRAG_THRESHOLD = 4

export function createBoard(orientation: Color, h: BoardHandlers): Board {
  const el = document.createElement('div')
  el.className = 'chess-board'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', 'Tablero')
  const squares = new Map<Square, HTMLButtonElement>()

  const ranks = orientation === 'white' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8]
  const files = orientation === 'white' ? [...FILES] : [...FILES].reverse()
  for (const r of ranks) {
    for (const f of files) {
      const sq = `${f}${r}` as Square
      const b = document.createElement('button')
      b.type = 'button'
      b.dataset.square = sq
      b.className = `chess-sq ${(FILES.indexOf(f) + r) % 2 === 0 ? 'light' : 'dark'}`
      const piece = document.createElement('span')
      piece.className = 'chess-piece'
      piece.setAttribute('aria-hidden', 'true')
      b.append(piece)
      if (f === files[0]) b.append(coord('rank', String(r)))
      if (r === ranks[7]) b.append(coord('file', f))
      squares.set(sq, b)
      el.append(b)
    }
  }

  let view: BoardView | null = null
  let drag: { from: Square; id: number; x: number; y: number; ghost: HTMLElement | null; half: number } | null = null
  let dragEndedAt = -Infinity
  // Flechas y círculos locales (botón derecho): solo con ratón, nunca viajan por la red.
  const arrows = createArrowLayer(el, orientation)
  let marks: Mark[] = []
  let markFrom: Square | null = null
  const setMarks = (m: Mark[]) => {
    marks = m
    arrows.set(marks)
  }

  const squareFrom = (t: EventTarget | null): Square | null => {
    const b = (t as Element | null)?.closest?.('[data-square]') as HTMLElement | null
    return b && el.contains(b) ? (b.dataset.square as Square) : null
  }

  const onClick = (e: MouseEvent) => {
    if (performance.now() - dragEndedAt < 80) return
    const sq = squareFrom(e.target)
    if (sq) h.onSquareClick(sq)
  }

  const onDown = (e: PointerEvent) => {
    if (e.button === 2) {
      markFrom = squareFrom(e.target)
      return
    }
    if (e.button !== 0) return
    if (marks.length) setMarks([])
    if (drag) return
    const sq = squareFrom(e.target)
    if (!sq || !view?.draggable(sq)) return
    drag = { from: sq, id: e.pointerId, x: e.clientX, y: e.clientY, ghost: null, half: 0 }
  }

  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return
      const src = squares.get(drag.from)!
      const piece = src.querySelector('.chess-piece')!
      const size = src.getBoundingClientRect().width
      // Capa en document.body: el tablero (overflow/contención) no puede ser su bloque contenedor.
      const g = document.createElement('div')
      g.className = 'chess-root chess-drag-layer'
      g.setAttribute('aria-hidden', 'true')
      Object.assign(g.style, {
        position: 'fixed', left: '0px', top: '0px', width: `${size}px`, height: `${size}px`,
        margin: '0', padding: '0', zIndex: '1000', pointerEvents: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      })
      const glyphEl = document.createElement('span')
      glyphEl.className = `chess-ghost ${[...piece.classList].filter((c) => c !== 'chess-piece').join(' ')}`
      glyphEl.textContent = piece.textContent
      glyphEl.style.fontSize = `${Math.round(size * 0.74)}px`
      g.append(glyphEl)
      document.body.append(g)
      drag.ghost = g
      drag.half = size / 2
      src.classList.add('dragging')
      el.setPointerCapture?.(e.pointerId)
      h.onDragStart(drag.from)
    }
    e.preventDefault()
    const half = drag.half
    drag.ghost.style.left = `${e.clientX - half}px`
    drag.ghost.style.top = `${e.clientY - half}px`
  }

  const endDrag = (e: PointerEvent, drop: boolean) => {
    if (!drag || e.pointerId !== drag.id) return
    const d = drag
    drag = null
    if (!d.ghost) return // fue un clic: lo gestiona onClick
    d.ghost.remove()
    squares.get(d.from)?.classList.remove('dragging')
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId)
    dragEndedAt = performance.now()
    if (!drop) return h.onDrop(d.from, null)
    const target = document.elementFromPoint?.(e.clientX, e.clientY) ?? null
    h.onDrop(d.from, squareFrom(target))
  }
  const onUp = (e: PointerEvent) => {
    if (e.button === 2) {
      const from = markFrom
      markFrom = null
      const to = squareFrom(e.target) ?? squareFrom(document.elementFromPoint?.(e.clientX, e.clientY) ?? null)
      if (from && to) setMarks(toggleMark(marks, from === to ? { kind: 'circle', sq: from } : { kind: 'arrow', from, to }))
      return
    }
    endDrag(e, true)
  }
  const onContextMenu = (e: Event) => e.preventDefault()
  const onCancel = (e: PointerEvent) => endDrag(e, false)

  el.addEventListener('click', onClick)
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel)
  el.addEventListener('contextmenu', onContextMenu)

  function render(v: BoardView) {
    view = v
    const targets = new Set(v.targets)
    v.pieces.forEach((row, ri) => row.forEach((p, fi) => {
      const sq = `${FILES[fi]}${8 - ri}` as Square
      const b = squares.get(sq)!
      const span = b.querySelector('.chess-piece') as HTMLElement
      span.textContent = p ? glyph(p.type) : ''
      span.className = `chess-piece${p ? (p.color === 'w' ? ' w' : ' b') : ''}`
      const t = targets.has(sq)
      b.classList.toggle('selected', v.selected === sq)
      b.classList.toggle('target', t)
      b.classList.toggle('capture', t && !!p)
      b.classList.toggle('last', !!v.lastMove && (v.lastMove.from === sq || v.lastMove.to === sq))
      b.classList.toggle('check', v.check === sq)
      const prepared = !!v.premove && (v.premove.from === sq || v.premove.to === sq)
      b.classList.toggle('premove', prepared)
      b.classList.toggle('grab', v.draggable(sq))
      const parts = [sq, p ? pieceName(p.type, p.color) : 'vacía']
      if (v.check === sq) parts.push('en jaque')
      if (v.selected === sq) parts.push('seleccionada')
      if (prepared) parts.push('jugada preparada')
      if (t) parts.push(p ? 'se puede capturar' : 'movimiento posible')
      b.setAttribute('aria-label', parts.join(', '))
      b.setAttribute('aria-pressed', String(v.selected === sq))
    }))
  }

  return {
    el,
    render,
    clearMarks: () => setMarks([]),
    destroy() {
      el.removeEventListener('click', onClick)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onCancel)
      el.removeEventListener('contextmenu', onContextMenu)
      arrows.destroy()
      drag?.ghost?.remove()
      drag = null
      el.remove()
    },
  }
}

function coord(kind: 'rank' | 'file', text: string) {
  const s = document.createElement('span')
  s.className = `chess-coord ${kind}`
  s.setAttribute('aria-hidden', 'true')
  s.textContent = text
  return s
}
