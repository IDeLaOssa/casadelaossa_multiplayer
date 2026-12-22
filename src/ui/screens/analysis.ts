import { Chess, type Square } from 'chess.js'
import { loadChessEntries, loadMatch } from '../../core/matches'
import type { MatchDoc, UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { createArrowLayer } from '../../games/chess/arrows'
import { createBoard, type BoardView } from '../../games/chess/board'
import { describeOutcome, rebuild, type Color, type Entry } from '../../games/chess/logic'
import { resolveTimeControl } from '../../games/chess/time-control'
import type { AnalyzedMove } from '../../games/chess/analysis/analyze'
import type { Engine } from '../../games/chess/analysis/engine'
import type { Mark } from '../../games/chess/analysis/classify'
import '../../games/chess/chess.css'
import { h } from '../dom'
import { routeHash } from '../router'

export type AnalysisParams = {
  matchId: string
  uid: string
  /** Para tests: motor falso. Por defecto se crea el de Stockfish al abrir la pantalla. */
  engineFactory?: () => Engine
  loadEntries?: (matchId: string) => Promise<Entry[]>
  loadMatch?: (matchId: string) => Promise<MatchDoc | null>
}

/** Símbolo y color de cada marca (mismos colores que chess.com). */
const SIMBOLO: Record<Exclude<Mark, null>, [string, string]> = {
  brilliant: ['!!', '#1baca6'],
  great: ['!', '#5c8bb0'],
  inaccuracy: ['?!', '#f7c045'],
  mistake: ['?', '#ffa459'],
  blunder: ['??', '#fa412d'],
}
const FALLOS: Mark[] = ['inaccuracy', 'mistake', 'blunder']
const COLOR_FLECHA = 'rgba(27, 172, 100, 0.85)'

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError'

export function mountAnalysis(container: HTMLElement, p: AnalysisParams): { destroy(): void } {
  const abort = new AbortController()
  let destroyed = false
  let engine: Engine | null = null
  const names = new Map<string, string>()
  let match: MatchDoc | null = null
  let me: Color = 'white'
  let moves: AnalyzedMove[] = []
  let pos = 0
  let hecho = false

  // ---- DOM ----
  const head = h('header', { class: 'an-head' })
  const status = h('p', { class: 'an-status', role: 'status', 'aria-live': 'polite' }, 'Cargando partida…')
  const boardSlot = h('div', { class: 'an-board-slot' })
  const evalFill = h('div', { class: 'an-eval-fill', style: 'height: 50%' })
  const evalBar = h('div', { class: 'an-eval', 'aria-hidden': 'true' }, evalFill)
  const list = h('ol', { class: 'an-moves' })
  const prev = h('button', { class: 'btn btn-small', type: 'button', 'aria-label': 'Jugada anterior' }, '◀')
  const next = h('button', { class: 'btn btn-small', type: 'button', 'aria-label': 'Jugada siguiente' }, '▶')
  const nav = h('div', { class: 'an-nav', hidden: true }, prev, next)
  // Una línea con la jugada actual, para verla sin bajar a la lista (móvil).
  const caption = h('p', { class: 'an-caption', 'aria-live': 'polite' })
  const root = h(
    'main',
    { class: 'screen screen-analysis chess-root' },
    head,
    status,
    h('div', { class: 'an-layout' }, h('div', { class: 'an-board-wrap' }, evalBar, boardSlot), h('div', { class: 'an-side' }, nav, caption, list)),
  )
  container.replaceChildren(root)

  // El tablero se crea al conocer la orientación; no admite interacción.
  let board: ReturnType<typeof createBoard> | null = null
  let arrow: ReturnType<typeof createArrowLayer> | null = null
  const ensureBoard = (): void => {
    if (board) return
    board = createBoard(me, { onSquareClick() {}, onDragStart() {}, onDrop() {} })
    arrow = createArrowLayer(board.el, me, COLOR_FLECHA)
    arrow.el.classList.add('an-best-arrow')
    evalBar.classList.toggle('is-flipped', me === 'black')
    boardSlot.replaceChildren(board.el)
  }

  const fenAt = (i: number): string => (i === 0 ? new Chess().fen() : moves[i - 1]!.fenAfter)

  const paintBoard = (): void => {
    ensureBoard()
    const fen = fenAt(pos)
    const chess = new Chess(fen)
    const m = pos > 0 ? moves[pos - 1]! : null
    const view: BoardView = {
      pieces: chess.board(),
      selected: null,
      targets: [],
      lastMove: m ? { from: m.uci.slice(0, 2) as Square, to: m.uci.slice(2, 4) as Square } : null,
      check: null,
      draggable: () => false,
    }
    if (chess.inCheck()) {
      for (const row of chess.board())
        for (const pc of row) if (pc && pc.type === 'k' && pc.color === chess.turn()) view.check = pc.square
    }
    board!.render(view)
    // Flecha con la mejor jugada cuando la jugada hecha no lo fue o tiene marca de fallo.
    const mostrar = !!m && m.best.length >= 4 && (m.best !== m.uci || FALLOS.includes(m.mark))
    arrow!.set(mostrar ? [{ kind: 'arrow', from: m!.best.slice(0, 2) as Square, to: m!.best.slice(2, 4) as Square }] : [])
    // Barra de ventaja: altura = % de victoria de las blancas (50 % en la posición inicial).
    evalFill.style.height = `${m ? winPct(m.evalAfter) : 50}%`
    for (const b of list.querySelectorAll<HTMLElement>('.an-move')) b.classList.toggle('is-current', Number(b.dataset.i) === pos - 1)
    caption.textContent = m ? captionOf(m, pos - 1) : ''
    prev.disabled = pos === 0
    next.disabled = pos >= moves.length
  }

  /** «3… Nf6 ?? · Mejor: g6»: la mejor solo si no fue la jugada. */
  const captionOf = (m: AnalyzedMove, i: number): string => {
    const n = Math.floor(i / 2) + 1
    const sym = m.mark ? ` ${SIMBOLO[m.mark][0]}` : ''
    let txt = `${n}${m.color === 'white' ? '.' : '…'} ${m.san}${sym}`
    if (m.best.length >= 4 && m.best !== m.uci) {
      try {
        const mejor = new Chess(m.fenBefore).move({ from: m.best.slice(0, 2), to: m.best.slice(2, 4), promotion: m.best[4] })
        txt += ` · Mejor: ${mejor.san}`
      } catch {
        // la mejor no es legal en esta posición: no se muestra
      }
    }
    return txt
  }

  let winPct: (cp: number) => number = () => 50

  const go = (i: number): void => {
    if (!hecho) return
    pos = Math.max(0, Math.min(moves.length, i))
    paintBoard()
    list.querySelector('.is-current')?.scrollIntoView?.({ block: 'nearest' })
  }

  prev.addEventListener('click', () => go(pos - 1))
  next.addEventListener('click', () => go(pos + 1))
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target
    if (t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.preventDefault()
    if (e.key === 'ArrowLeft') go(pos - 1)
    else if (e.key === 'ArrowRight') go(pos + 1)
  }
  document.addEventListener('keydown', onKey)

  const nameOf = (c: Color): string => names.get(match?.players[c === 'white' ? 0 : 1] ?? '') ?? '…'
  let resumen: Record<Color, string> = { white: '', black: '' }
  let resultado = ''
  const paintHead = (): void => {
    if (!match) return
    const fila = (c: Color) =>
      h(
        'div',
        { class: `an-player ${c}` },
        h('span', { class: `chess-dot ${c}` }),
        h('strong', {}, nameOf(c)),
        h('span', { class: 'an-summary' }, resumen[c]),
      )
    head.replaceChildren(
      fila('white'),
      fila('black'),
      h('p', { class: 'an-meta' }, [resolveTimeControl(match.options).label, resultado].filter(Boolean).join(' · ')),
    )
  }
  const unUsers = watchUsers((users: UserDoc[]) => {
    for (const u of users) names.set(u.uid, u.name)
    paintHead()
  })

  const fallo = (): void => {
    if (destroyed) return
    const volver = h('a', { class: 'btn btn-primary', href: routeHash('menu') }, 'Volver')
    root.replaceChildren(h('p', { class: 'an-error', role: 'alert' }, 'No se ha podido cargar la partida'), volver)
  }

  const arranca = async (): Promise<void> => {
    try {
      const m = await (p.loadMatch ?? loadMatch)(p.matchId)
      if (destroyed) return
      // Nunca se analiza una partida en curso, de otro juego o ajena (sería ayuda del motor).
      if (!m || m.game !== 'chess' || m.status === 'active' || !m.players.includes(p.uid)) throw new Error('match-not-analyzable')
      const entries = await (p.loadEntries ?? loadChessEntries)(p.matchId)
      if (destroyed) return
      match = m
      me = m.players[1] === p.uid ? 'black' : 'white'
      const state = rebuild(entries, undefined, resolveTimeControl(m.options))
      resultado = state.outcome ? describeOutcome(state.outcome, me) : ''
      paintHead()
      paintBoard()

      // El motor y la clasificación se cargan solo ahora (ni el motor ni el Worker existen antes).
      const [{ analyzeGame }, { createEngine }, { summaryText, winPercent }] = await Promise.all([
        import('../../games/chess/analysis/analyze'),
        p.engineFactory ? Promise.resolve({ createEngine: p.engineFactory }) : import('../../games/chess/analysis/engine'),
        import('../../games/chess/analysis/classify'),
      ])
      if (destroyed) return
      winPct = winPercent
      engine = createEngine()
      let r: Awaited<ReturnType<typeof analyzeGame>>
      try {
        r = await analyzeGame(
          state.sans,
          engine,
          (done, total) => {
            if (!destroyed) status.textContent = `Analizando… ${done}/${total}`
          },
          abort.signal,
        )
      } finally {
        engine.destroy() // ya no hace falta (ni tras un fallo); destroy() es idempotente
      }
      if (destroyed) return
      moves = r.moves
      for (const c of ['white', 'black'] as const) {
        resumen[c] = summaryText(moves.filter((x) => x.color === c).map((x) => x.mark), r.accuracy[c])
      }
      const celda = (mv: AnalyzedMove | undefined, i: number): HTMLElement => {
        if (!mv) return h('span', { class: 'an-empty' })
        const sym = mv.mark ? SIMBOLO[mv.mark] : null
        const b = h('button', { class: 'an-move', type: 'button', 'data-i': String(i) }, mv.san, sym ? h('span', { class: 'an-mark', style: `color:${sym[1]}` }, sym[0]) : null)
        b.addEventListener('click', () => go(i + 1))
        return b
      }
      // Una fila por número de jugada: número | blancas | negras.
      const filas: HTMLElement[] = []
      for (let i = 0; i < moves.length; i += 2) {
        filas.push(h('li', { class: 'an-row' }, h('span', { class: 'an-num' }, `${i / 2 + 1}.`), celda(moves[i], i), celda(moves[i + 1], i + 1)))
      }
      list.replaceChildren(...filas)
      status.textContent = ''
      status.hidden = true
      nav.hidden = false
      hecho = true
      paintHead()
      paintBoard()
    } catch (err) {
      if (destroyed || isAbort(err)) return
      console.error('análisis: error', err)
      fallo()
    }
  }
  void arranca()

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      abort.abort()
      engine?.destroy()
      unUsers()
      document.removeEventListener('keydown', onKey)
      board?.destroy()
    },
  }
}
