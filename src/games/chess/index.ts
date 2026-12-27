import type { Move, PieceSymbol, Square } from 'chess.js'
import type { GameInstance, GameModule, MatchSession } from '../../core/contracts'
import { createBoard, glyph, pieceName } from './board'
import { formatClock } from './clock'
import { CLOCK_TICK_MS, ECHO_TIMEOUT_MS, FLAG_GRACE_MS, FLAG_TRUST_MS } from './config'
import {
  applyEntry, capturedBy, chessStats, describeOutcome, initialState, materialDiff, other, toMatchResult,
  type ChessMsg, type Color, type Entry,
} from './logic'
import {
  dragPremove, dropPremove, NO_PREMOVE, premoveTargets, resolvePremove, tapPremove, type PremoveState,
} from './premove'
import { TIME_CONTROLS, resolveTimeControl } from './time-control'
import './chess.css'

const now = () => performance.now()
const COLOR_LABEL: Record<Color, string> = { white: 'Blancas', black: 'Negras' }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, text)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

export function mountChess(container: HTMLElement, session: MatchSession): GameInstance {
  const me: Color = session.isHost ? 'white' : 'black'
  const opp = other(me)
  const control = resolveTimeControl(session.options)
  const state = initialState(undefined, control)

  let destroyed = false
  let finished = false
  let replaying = true
  let turnStartedAt = now()
  let awaitingEcho = false
  let flagSent = false
  let oppZeroSince: number | null = null
  let selected: Square | null = null
  /** Jugada preparada: solo en memoria, así que una recarga la descarta. */
  let pre: PremoveState = NO_PREMOVE
  let promotion: { from: Square; to: Square; moves: Move[] } | null = null
  let confirmResign = false
  let timer: ReturnType<typeof setInterval> | null = null
  let echoTimer: ReturnType<typeof setTimeout> | null = null

  // ---- DOM ----
  const root = el('div', 'chess-root chess-game')
  root.setAttribute('aria-label', 'Partida de ajedrez')
  const playerBar = (color: Color, name: string, side: 'me' | 'opponent') => {
    const bar = el('div', `chess-player ${color} ${side === 'me' ? 'own' : 'rival'}`)
    const who = el('div', 'chess-who')
    const nameEl = el('span', 'chess-name', name)
    nameEl.dataset.player = side // la pantalla de partida marca aquí al campeón
    who.append(el('span', `chess-dot ${color}`), nameEl, el('span', 'chess-side', COLOR_LABEL[color]))
    const clock = el('div', 'chess-clock')
    clock.setAttribute('role', 'timer')
    clock.setAttribute('aria-label', `Reloj de ${COLOR_LABEL[color].toLowerCase()}`)
    const captured = el('div', 'chess-captured')
    captured.setAttribute('aria-label', `Piezas capturadas por ${COLOR_LABEL[color].toLowerCase()}`)
    const id = el('div', 'chess-id')
    id.append(who, captured)
    bar.append(id, clock)
    return { bar, clock, captured }
  }
  const top = playerBar(opp, session.opponent.name, 'opponent')
  const bottom = playerBar(me, session.me.name, 'me')
  const byColor = <T>(mine: T, theirs: T): Record<Color, T> =>
    me === 'white' ? { white: mine, black: theirs } : { white: theirs, black: mine }
  const clocks = byColor(bottom.clock, top.clock)
  const bars = byColor(bottom.bar, top.bar)
  const capturedEls = byColor(bottom.captured, top.captured)

  const board = createBoard(me, {
    onSquareClick,
    onDragStart(sq) {
      if (oppTurn()) pre = dragPremove(sq)
      else selected = sq
      render()
    },
    onDrop(from, to) {
      if (oppTurn()) {
        pre = dropPremove(pre, from, to, state.chess, myPiece)
        return render()
      }
      if (to && to !== from && targetsOf(from).includes(to)) return tryMove(from, to)
      if (to !== from) selected = null
      render()
    },
  })
  const boardWrap = el('div', 'chess-board-wrap')
  const promo = el('div', 'chess-promo')
  promo.setAttribute('role', 'dialog')
  promo.setAttribute('aria-label', 'Elige la pieza de promoción')
  promo.hidden = true
  boardWrap.append(board.el, promo)

  const status = el('p', 'chess-status')
  status.setAttribute('aria-live', 'polite')
  const offerBar = el('div', 'chess-offer')
  const actions = el('div', 'chess-actions')
  offerBar.append(
    el('span', undefined, 'Tu rival ofrece tablas.'),
    button('Aceptar', 'chess-btn', () => send({ t: 'accept-draw' })),
    button('Rechazar', 'chess-btn ghost', () => send({ t: 'decline-draw' })),
  )
  const offerBtn = button('Ofrecer tablas', 'chess-btn ghost', () => send({ t: 'offer-draw' }))
  const resignBtn = button('Rendirse', 'chess-btn danger', () => {
    confirmResign = true
    renderActions()
    noBtn.focus()
  })
  const confirmText = el('span', 'chess-confirm', '¿Seguro que quieres rendirte?')
  const yesBtn = button('Sí, rendirme', 'chess-btn danger', () => {
    confirmResign = false
    send({ t: 'resign' })
  })
  const noBtn = button('No', 'chess-btn ghost', () => {
    confirmResign = false
    renderActions()
    resignBtn.focus()
  })
  actions.append(offerBtn, resignBtn, confirmText, yesBtn, noBtn)
  const moveList = el('ol', 'chess-moves')
  moveList.setAttribute('aria-label', 'Jugadas')

  const side = el('div', 'chess-side-panel')
  side.append(status, offerBar, actions, moveList)
  const main = el('div', 'chess-main')
  const controlTag = el('p', 'chess-control', control.label)
  main.append(controlTag, top.bar, boardWrap, bottom.bar)
  root.append(main, side)
  container.append(root)

  // ---- lógica de interacción ----
  const myTurn = () => !state.outcome && state.turn === me && !awaitingEcho
  const pieceAt = (sq: Square) => state.chess.get(sq)
  const myPiece = me === 'white' ? 'w' : 'b'
  const mine = (sq: Square) => pieceAt(sq)?.color === myPiece
  const oppTurn = () => !state.outcome && state.turn === opp
  const targetsOf = (sq: Square): Square[] =>
    myTurn() && mine(sq) ? [...new Set(state.chess.moves({ square: sq, verbose: true }).map((m) => m.to))] : []

  function displayed(c: Color): number {
    if (!state.outcome && state.turn === c) return state.clock[c] - (now() - turnStartedAt)
    return state.clock[c]
  }

  function send(msg: ChessMsg): boolean {
    if (destroyed || state.outcome) return false
    try {
      session.net.send(msg)
      return true
    } catch (e) {
      console.error('ajedrez: no se pudo enviar', e)
      return false
    }
  }

  function clearEchoTimer() {
    if (echoTimer !== null) clearTimeout(echoTimer)
    echoTimer = null
  }

  function onSquareClick(sq: Square) {
    if (promotion) return
    if (oppTurn()) {
      pre = tapPremove(pre, sq, state.chess, myPiece)
      return render()
    }
    if (selected && sq !== selected && targetsOf(selected).includes(sq)) return tryMove(selected, sq)
    selected = selected !== sq && mine(sq) && myTurn() ? sq : null
    render()
  }

  function tryMove(from: Square, to: Square) {
    if (!myTurn() || displayed(me) <= 0) return
    const moves = state.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to)
    if (moves.length === 0) return
    if (moves.some((m) => m.promotion)) {
      selected = from
      openPromotion({ from, to, moves })
      return render()
    }
    commit(moves[0]!.san)
  }

  function commit(san: string) {
    selected = null
    closePromotion()
    awaitingEcho = true
    if (send({ t: 'move', san, spent: Math.max(0, Math.round(now() - turnStartedAt)) })) {
      clearEchoTimer()
      echoTimer = setTimeout(() => {
        echoTimer = null
        if (destroyed || !awaitingEcho) return
        console.warn('ajedrez: la jugada no ha vuelto por el canal; se desbloquea el tablero')
        awaitingEcho = false
        render()
      }, ECHO_TIMEOUT_MS)
    } else {
      awaitingEcho = false
    }
    render()
  }

  /** Ya me toca: juega la preparada si es legal; si no, se descarta. */
  function playPremove() {
    const p = pre.premove
    if (destroyed || !p || !myTurn()) return
    pre = NO_PREMOVE
    const san = displayed(me) > 0 ? resolvePremove(state.chess, p) : null
    if (san) commit(san)
    else render()
  }

  /** Al cambiar la partida: al acabar se borra; con solo el origen elegido, sigue seleccionado. */
  function settlePremove() {
    if (state.outcome) pre = NO_PREMOVE
    if (state.turn !== me || !pre.origin) return
    selected = mine(pre.origin) ? pre.origin : null
    pre = NO_PREMOVE
  }

  // Sin conexión no se guarda nada preparado: al volver se decide de nuevo.
  const onOffline = () => {
    pre = NO_PREMOVE
    render()
  }
  window.addEventListener('offline', onOffline)

  // ---- mensajes ----
  /**
   * Guarda local (logic.ts sigue siendo puro): una bandera del rival contra
   * mi color con mi reloj aún por encima de FLAG_TRUST_MS no se aplica aquí.
   * Si era falsa, sigo jugando y mi reporte no coincidirá con el suyo
   * (disputa). Si era honesta, mi propio reloj llegará a 0 y la cantaré yo.
   */
  function distrustedFlag(entry: Entry, from: 'me' | 'opponent'): boolean {
    if (entry.t !== 'flag' || from !== 'opponent' || entry.side !== me || state.outcome) return false
    if (displayed(me) <= FLAG_TRUST_MS) return false
    console.warn('ajedrez: se ignora una bandera del rival con tiempo en el reloj')
    return true
  }

  const unsubscribe = session.net.onMessage((data, from) => {
    if (destroyed || !data || typeof data !== 'object') return
    const entry = { ...(data as ChessMsg), by: from === 'me' ? me : opp } as Entry
    if (distrustedFlag(entry, from)) return
    const moves = state.sans.length
    applyEntry(state, entry)
    if (state.sans.length !== moves) {
      // empieza el turno del otro en este cliente
      turnStartedAt = now()
      awaitingEcho = false
      flagSent = false
      oppZeroSince = null
      selected = null
      closePromotion()
      board.clearMarks()
      // Detrás de este oyente: enviar desde dentro podría adelantar mi jugada a la suya en el canal.
      if (!replaying && pre.premove) queueMicrotask(playPremove)
    }
    settlePremove()
    if (entry.t === 'move' && from === 'me') awaitingEcho = false
    if (!awaitingEcho) clearEchoTimer()
    if (!replaying) update()
  })
  replaying = false
  turnStartedAt = now() // tras recargar, el turno en curso vuelve a contar desde 0 (limitación aceptada)

  function update() {
    if (state.outcome && !finished) {
      finished = true
      stopTimer()
      clearEchoTimer()
      session.finish({ ...toMatchResult(state.outcome, me), stats: chessStats(state, me) })
    }
    render()
  }

  // ---- reloj ----
  function tick() {
    if (destroyed || state.outcome) return stopTimer()
    renderClocks()
    if (flagSent) return
    const t = state.turn
    if (displayed(t) > 0) {
      oppZeroSince = null
      return
    }
    if (t === me) {
      flagSent = true
      send({ t: 'flag', side: me })
    } else {
      oppZeroSince ??= now()
      if (now() - oppZeroSince >= FLAG_GRACE_MS) {
        flagSent = true
        send({ t: 'flag', side: opp })
      }
    }
  }
  function stopTimer() {
    if (timer !== null) clearInterval(timer)
    timer = null
  }

  // ---- pintado ----
  function renderClocks() {
    for (const c of ['white', 'black'] as const) {
      const ms = displayed(c)
      clocks[c].textContent = formatClock(ms)
      clocks[c].classList.toggle('running', !state.outcome && state.turn === c)
      clocks[c].classList.toggle('low', ms < 20_000)
      bars[c].classList.toggle('to-move', !state.outcome && state.turn === c)
    }
  }

  function checkSquare(): Square | null {
    if (!state.chess.inCheck()) return null
    const k = state.chess.turn()
    for (const row of state.chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === k) return p.square
    return null
  }

  function render() {
    if (destroyed) return
    const preparing = oppTurn()
    const view = {
      pieces: state.chess.board(),
      selected: preparing ? pre.origin : selected,
      targets: preparing
        ? pre.origin ? premoveTargets(state.chess, pre.origin, myPiece) : []
        : selected ? targetsOf(selected) : [],
      lastMove: state.lastMove,
      check: checkSquare(),
      premove: pre.premove,
      draggable: (sq: Square) => !promotion && (myTurn() || preparing) && mine(sq),
    }
    board.render(view)
    renderClocks()
    renderStatus()
    renderActions()
    renderMoves()
    renderCaptured()
  }

  /** El selector se construye y enfoca solo al abrirse; los repintados no tocan el foco. */
  function openPromotion(p: NonNullable<typeof promotion>) {
    promotion = p
    promo.replaceChildren()
    promo.append(el('p', 'chess-promo-title', 'Promocionar a'))
    const row = el('div', 'chess-promo-row')
    for (const type of ['q', 'r', 'b', 'n'] as PieceSymbol[]) {
      const m = p.moves.find((x) => x.promotion === type)
      if (!m) continue
      const b = button(glyph(type), `chess-promo-btn ${me === 'white' ? 'w' : 'b'}`, () => commit(m.san))
      b.setAttribute('aria-label', pieceName(type, me === 'white' ? 'w' : 'b'))
      row.append(b)
    }
    promo.append(row, button('Cancelar', 'chess-btn ghost', () => {
      closePromotion()
      selected = null
      render()
    }))
    promo.hidden = false
    ;(row.firstElementChild as HTMLElement | null)?.focus()
  }

  function closePromotion() {
    promotion = null
    promo.hidden = true
    promo.replaceChildren()
  }

  function renderStatus() {
    status.classList.toggle('over', !!state.outcome)
    if (state.outcome) status.textContent = describeOutcome(state.outcome, me)
    else if (state.turn === me) status.textContent = state.chess.inCheck() ? '¡Jaque! Te toca mover.' : 'Te toca mover.'
    else if (pre.premove) status.textContent = `Jugada preparada: ${pre.premove.from} → ${pre.premove.to}.`
    else status.textContent = state.chess.inCheck() ? 'Jaque al rival. Esperando su jugada…' : 'Esperando la jugada del rival…'
  }

  function renderActions() {
    const over = !!state.outcome
    offerBar.hidden = over || state.pendingOffer !== opp
    actions.hidden = over
    if (over) return
    for (const e of [resignBtn, offerBtn]) e.hidden = confirmResign
    for (const e of [confirmText, yesBtn, noBtn]) e.hidden = !confirmResign
    offerBtn.textContent = state.pendingOffer === me ? 'Tablas ofrecidas' : 'Ofrecer tablas'
    offerBtn.disabled = state.pendingOffer !== null
  }

  /** Piezas capturadas bajo cada nombre y «+N» a quien va por delante. */
  function renderCaptured() {
    const fen = state.chess.fen()
    if (capturedEls.white.dataset.fen === fen) return
    const caps = capturedBy(state.sans)
    const diff = materialDiff(fen)
    for (const c of ['white', 'black'] as const) {
      const box = capturedEls[c]
      box.dataset.fen = fen
      box.replaceChildren()
      // lo que captura un color son piezas del otro
      for (const t of caps[c]) {
        const p = el('span', `chess-cap-piece ${c === 'white' ? 'b' : 'w'}`, glyph(t))
        p.setAttribute('aria-hidden', 'true')
        box.append(p)
      }
      const ahead = c === 'white' ? diff : -diff
      if (ahead > 0) box.append(el('span', 'chess-adv', `+${ahead}`))
      box.setAttribute('aria-label', `Piezas capturadas por ${COLOR_LABEL[c].toLowerCase()}${ahead > 0 ? `, ventaja de ${ahead}` : ''}`)
    }
  }

  function renderMoves() {
    if (moveList.childElementCount === Math.ceil(state.sans.length / 2) && moveList.dataset.n === String(state.sans.length)) return
    moveList.replaceChildren()
    for (let i = 0; i < state.sans.length; i += 2) {
      const li = el('li')
      li.append(el('span', 'w', state.sans[i]), el('span', 'b', state.sans[i + 1] ?? ''))
      moveList.append(li)
    }
    moveList.dataset.n = String(state.sans.length)
    moveList.scrollTop = moveList.scrollHeight
  }

  update()
  if (!state.outcome) timer = setInterval(tick, CLOCK_TICK_MS)

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      unsubscribe()
      window.removeEventListener('offline', onOffline)
      stopTimer()
      clearEchoTimer()
      board.destroy()
      root.remove()
    },
  }
}

export const chessModule: GameModule = {
  id: 'chess',
  name: 'Ajedrez',
  mode: 'turns',
  immersive: true,
  options: [{
    key: 'time',
    label: 'Ritmo',
    display: 'select',
    summary: true,
    choices: TIME_CONTROLS.map((t) => ({ value: t.id, label: t.label })),
  }],
  mount: mountChess,
}
