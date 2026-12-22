import { loadMatchStats } from '../../core/match-stats'
import { listMatchesOf, watchMatch } from '../../core/matches'
import type { MatchDoc, UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { GAME_CATALOG, REASON_TEXT, formatDelta, gameName, outcomeFor } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { launchConfetti } from '../components/confetti'
import { countUp } from '../components/count-up'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { h, type Cleanup } from '../dom'
import { prefersReducedMotion } from '../motion'
import { routeHash } from '../router'
import { currentStreak } from '../stats'
import { advanceByRace } from '../../core/tournaments'
import { matchWinner } from '../tournament-view'

const COUNT_MS = 1500

export type ResultParams = { id: string; uid: string }

/**
 * Opciones de la revancha. En un cruce del torneo sigue siendo la carrera del cruce mientras
 * esta no lo haya decidido (empate, anulada o sin resultado); si ya lo decidió, es una carrera
 * normal en el mismo circuito (el cruce ya no admite retos).
 */
function rematchOptions(m: MatchDoc): Record<string, string> {
  const winner = matchWinner(m)
  if (!m.options?.tournament || winner === null || winner === 'draw') return m.options
  const { tournament: _t, slot: _s, ...rest } = m.options
  return rest
}

export function render(container: HTMLElement, params: ResultParams): Cleanup {
  const { id, uid } = params
  let match: MatchDoc | null = null
  const users = new Map<string, UserDoc>()
  let closeFlow: (() => void) | null = null

  let disposed = false
  // La celebración (confeti, sacudida, racha) sale una sola vez por pantalla,
  // lleguen los snapshots que lleguen; el contador, cuando ya se conoce mi ELO.
  let celebrated = false
  let countStarted = false
  const cancels: Array<() => void> = []

  const title = h('h1', { class: 'result-title' }, 'Resultado')
  const streakBadge = h('p', { class: 'result-streak', hidden: true })
  const sub = h('p', { class: 'lede result-sub', role: 'status', 'aria-live': 'polite' }, 'Cargando…')
  const players = h('div', { class: 'result-players' })
  const rematch = h('button', { class: 'btn btn-primary', type: 'button', hidden: true }, 'Revancha')
  const ranking = h('a', { class: 'btn btn-ghost', href: routeHash('rankings'), hidden: true }, 'Ver clasificación')
  const analyze = h('a', { class: 'btn btn-ghost result-analyze', href: routeHash('analisis', { id }), hidden: true }, '🔍 Analizar partida')
  const bracket = h('a', { class: 'btn btn-ghost result-bracket', href: '#/menu', hidden: true }, 'Ver cuadro')
  /** El avance del cruce del torneo se pide una sola vez por pantalla. */
  let advanceAsked = false
  const statsBox = h('div', { class: 'result-stats-wrap' })
  const card = h('section', { class: 'result-card' }, title, streakBadge, sub, players, statsBox, h('div', { class: 'row-actions' }, rematch, bracket, analyze, ranking))
  container.replaceChildren(h('main', { class: 'screen screen-result' }, card))

  // Estadísticas guardadas por la sesión al terminar; sin ellas (historial, otra pestaña) no hay tabla.
  const stats = loadMatchStats(id)
  if (stats && stats.rows.length > 0) {
    statsBox.replaceChildren(
      h(
        'table',
        { class: 'result-stats' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, ''), h('th', { scope: 'col' }, 'Tú'), h('th', { scope: 'col' }, 'Rival'))),
        h(
          'tbody',
          {},
          ...stats.rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.label), h('td', {}, r.me), h('td', {}, r.opp))),
        ),
      ),
    )
  }

  const name = (u: string): string => users.get(u)?.name ?? '…'

  // Cada jugador se crea una vez y se actualiza en sitio: así un snapshot nuevo
  // no destruye el contador de ELO que está animándose.
  type Side = { root: HTMLElement; thumb: HTMLElement; name: HTMLElement; delta: HTMLElement; elo: HTMLElement; num: HTMLElement }
  const makeSide = (): Side => {
    const thumb = h('span', { class: 'result-thumb' })
    const nameEl = h('span', { class: 'result-name' })
    const delta = h('span', { class: 'result-delta is-pending' }, '—')
    const num = h('span', { class: 'result-elo-num' })
    const elo = h('span', { class: 'result-elo', hidden: true }, num, ' ELO')
    return { root: h('div', { class: 'result-player' }, thumb, nameEl, delta, elo), thumb, name: nameEl, delta, elo, num }
  }
  const mySide = makeSide()
  const theirSide = makeSide()
  players.replaceChildren(mySide.root, h('span', { class: 'vs' }, 'vs'), theirSide.root)
  mySide.root.classList.add('is-me')

  const celebrate = (m: MatchDoc, outcome: 'win' | 'loss' | 'draw'): void => {
    celebrated = true
    if (outcome === 'loss' && !prefersReducedMotion()) card.classList.add('shake')
    if (outcome !== 'win') return
    const color = GAME_CATALOG.find((g) => g.id === m.game)?.color
    cancels.push(launchConfetti(card, [...(color ? [color] : []), '#ffd23f', '#ffffff']))
    listMatchesOf(uid, 1000)
      .then((list) => {
        if (disposed) return
        const n = currentStreak(list, uid)
        if (n < 2) return
        streakBadge.textContent = `Racha de ${n}`
        streakBadge.hidden = false
      })
      .catch((err) => console.error('resultado: no se pudo leer la racha', err))
  }

  const paintSide = (side: Side, p: string, m: MatchDoc, isMe: boolean, outcome: 'win' | 'loss' | 'draw' | null): void => {
    const u = users.get(p)
    const d = m.eloDelta?.[p]
    // El rating nuevo está aplicado cuando el usuario ya lleva esta partida como
    // última (applyMatchElo lo escribe en la misma transacción que el rating).
    const after = u && u.lastMatchId === id ? ratingOf(u, m.game).elo : null
    side.thumb.replaceChildren(u ? avatarThumb(u, 72) : h('span', { class: 'thumb thumb-initial', style: '--s:72px' }, '?'))
    side.name.textContent = name(p)
    side.delta.textContent = d === undefined ? '—' : formatDelta(d)
    side.delta.className = `result-delta ${d === undefined ? 'is-pending' : d > 0 ? 'is-up' : d < 0 ? 'is-down' : ''}`
    side.elo.hidden = d === undefined || after === null
    if (d === undefined || after === null || (countStarted && isMe)) return
    if (isMe && outcome) {
      countStarted = true
      cancels.push(countUp(side.num, after - d, after, COUNT_MS))
    } else {
      side.num.textContent = String(after)
    }
  }

  const paint = (): void => {
    const m = match
    if (!m) return
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const myReport = m.reports?.[uid]
    const theirReport = m.reports?.[oppUid]
    card.dataset.status = m.status
    card.classList.remove('is-win', 'is-loss', 'is-draw')

    const outcome = outcomeFor(m, uid)
    const reason = (myReport ?? theirReport)?.reason
    const reasonText = reason ? REASON_TEXT[reason] : ''
    if (m.status === 'applied' && outcome) {
      card.classList.add(`is-${outcome}`)
      title.textContent = outcome === 'win' ? '¡Has ganado!' : outcome === 'loss' ? 'Has perdido' : 'Tablas'
      sub.textContent = m.resolution
        ? `${gameName(m.game)} · resuelta por el administrador`
        : `${gameName(m.game)}${reasonText ? ` · ${reasonText}` : ''}`
    } else if (m.status === 'disputed') {
      title.textContent = 'Resultado en disputa'
      sub.textContent = 'Resultado en disputa, lo revisará el administrador.'
    } else if (m.status === 'annulled') {
      title.textContent = 'Partida anulada'
      sub.textContent = 'No cuenta para el ranking.'
    } else if (m.status === 'finished') {
      title.textContent = 'Partida terminada'
      sub.textContent = 'Aplicando el ELO…'
    } else if (myReport) {
      const w = myReport.winner === 'draw' ? 'Tablas' : myReport.winner === uid ? 'Has ganado' : 'Has perdido'
      title.textContent = w
      sub.textContent = 'Esperando al rival…'
    } else {
      title.textContent = 'La partida sigue en juego'
      sub.replaceChildren(h('a', { class: 'link', href: routeHash('match', { id }) }, 'Volver a la partida'))
    }

    const celebrating = m.status === 'applied' ? outcome : null
    if (celebrating && !celebrated) celebrate(m, celebrating)
    paintSide(mySide, uid, m, true, celebrating)
    paintSide(theirSide, oppUid, m, false, celebrating)
    ranking.href = routeHash('rankings', { game: m.game })
    ranking.hidden = false
    analyze.hidden = !(m.game === 'chess' && m.status !== 'active' && m.players.includes(uid))
    // Con la carrera de un cruce aún sin cerrar (en juego o en disputa) las reglas no admiten
    // otro reto del cruce: la revancha espera a que se sepa el resultado.
    const slotOpen = !!m.options?.tournament && (m.status === 'active' || m.status === 'disputed')
    rematch.hidden = slotOpen || (m.status === 'active' && !myReport)
    paintTournament(m)
  }

  /** Carrera de un cruce del torneo: al terminar, hace avanzar al ganador (idempotente) y enlaza el cuadro. */
  const paintTournament = (m: MatchDoc): void => {
    const tid = m.options?.tournament
    const sid = m.options?.slot
    const done = m.status === 'finished' || m.status === 'applied'
    bracket.hidden = !(tid && sid && done)
    if (!tid || !sid || !done) return
    bracket.href = routeHash('torneo', { id: tid })
    if (advanceAsked) return
    advanceAsked = true
    try {
      advanceByRace(tid, sid).catch((err) => console.error('resultado: no se pudo avanzar el cruce del torneo', err))
    } catch (err) {
      console.error('resultado: no se pudo avanzar el cruce del torneo', err)
    }
  }

  rematch.addEventListener('click', () => {
    const m = match
    if (!m) return
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    closeFlow?.()
    closeFlow = startChallengeFlow({ me: uid, opponent: { uid: oppUid, name: name(oppUid) }, game: m.game, options: rematchOptions(m), rematch: true })
  })

  const unMatch = watchMatch(id, (m) => {
    match = m
    paint()
  })
  const unUsers = watchUsers((list) => {
    for (const u of list) users.set(u.uid, u)
    paint()
  })
  return () => {
    disposed = true
    for (const cancel of cancels) cancel()
    unMatch()
    unUsers()
    closeFlow?.()
  }
}
