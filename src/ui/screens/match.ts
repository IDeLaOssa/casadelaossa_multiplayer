import type { GameInstance, InputSource, MatchSession } from '../../core/contracts'
import { claimAbandon, watchMatch } from '../../core/matches'
import { setPlaying, watchPresence, type PresenceState } from '../../core/presence'
import { createMatchSession } from '../../core/session'
import type { MatchDoc, UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { createKeyboardMouseInput } from '../../input/keyboard-mouse'
import { gameName } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { confirmDialog } from '../components/modal'
import { h, type Cleanup } from '../dom'
import { navigate, routeHash } from '../router'

/** Tiempo que el rival puede estar desconectado antes de reclamar la victoria. */
export const ABANDON_MS = 30_000

export type MatchParams = { id: string; uid: string }

function playerCard(u: UserDoc, m: MatchDoc, side: 'me' | 'opponent'): HTMLElement {
  return h(
    'div',
    { class: `match-player match-${side}` },
    avatarThumb(u, 48),
    h(
      'div',
      { class: 'match-player-text' },
      h('span', { class: 'match-player-name' }, u.name),
      h('span', { class: 'match-player-elo' }, `${ratingOf(u, m.game).elo} ELO`),
    ),
  )
}

export function render(container: HTMLElement, params: MatchParams): Cleanup {
  const { id, uid } = params
  let disposed = false
  let match: MatchDoc | null = null
  let users: UserDoc[] | null = null
  let started = false
  let session: MatchSession | null = null
  let game: GameInstance | null = null
  let input: InputSource | null = null
  let unPresence: (() => void) | null = null
  let offlineSince: number | null = null
  let abandonTimer: ReturnType<typeof setInterval> | null = null
  let claiming = false
  let leaving = false

  const status = h('p', { class: 'loading' }, 'Cargando la partida…')
  const head = h('div', { class: 'match-head', hidden: true })
  const notice = h('p', { class: 'match-notice', role: 'status', 'aria-live': 'polite', hidden: true })
  const stage = h('div', { class: 'match-stage' })
  const leave = h('button', { class: 'btn btn-ghost btn-small btn-leave', type: 'button', hidden: true }, 'Abandonar')
  container.replaceChildren(h('main', { class: 'screen screen-match' }, head, notice, status, stage))

  const goResult = (): void => {
    if (leaving || disposed) return
    leaving = true
    navigate(routeHash('result', { id }), { replace: true })
  }

  const stopAbandonWatch = (): void => {
    if (abandonTimer) clearInterval(abandonTimer)
    abandonTimer = null
    offlineSince = null
    notice.hidden = true
  }

  const start = (m: MatchDoc, all: UserDoc[]): void => {
    started = true
    const me = all.find((u) => u.uid === uid)
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const opp = all.find((u) => u.uid === oppUid)
    const module = getGame(m.game)
    if (!me || !opp || !m.players.includes(uid)) {
      status.textContent = 'No juegas en esta partida.'
      status.append(' ', h('a', { class: 'link', href: '#/lobby' }, 'Volver al lobby'))
      return
    }
    if (!module) {
      status.textContent = `${gameName(m.game)} aún no está disponible.`
      return
    }
    status.hidden = true
    head.hidden = false
    head.replaceChildren(
      playerCard(me, m, 'me'),
      h('div', { class: 'match-vs' }, h('span', { class: 'match-game' }, gameName(m.game)), h('span', { class: 'vs' }, 'vs'), leave),
      playerCard(opp, m, 'opponent'),
    )
    leave.hidden = false

    input = createKeyboardMouseInput(stage)
    session = createMatchSession(id, me, opp, m, input, () => goResult())
    void setPlaying(uid, true).catch((err) => console.error('partida: no se pudo marcar "jugando"', err))
    try {
      game = module.mount(stage, session)
    } catch (err) {
      console.error('partida: el juego no se pudo montar', err)
      status.hidden = false
      status.textContent = 'El juego no se ha podido cargar. Recarga la página.'
    }

    // Rival desconectado más de 30 s seguidos → victoria por abandono.
    unPresence = watchPresence((pres: Record<string, PresenceState>) => {
      const state = pres[opp.uid] ?? 'offline'
      if (state !== 'offline' || claiming) {
        if (!claiming) stopAbandonWatch()
        return
      }
      if (offlineSince !== null) return
      offlineSince = Date.now()
      const tick = (): void => {
        if (offlineSince === null || claiming) return
        const left = Math.max(0, Math.ceil((offlineSince + ABANDON_MS - Date.now()) / 1000))
        notice.hidden = false
        notice.textContent = `${opp.name} se ha desconectado. Si no vuelve en ${left} s, ganas la partida.`
        if (left <= 0) void claim(opp.name)
      }
      tick()
      abandonTimer = setInterval(tick, 500)
    })
  }

  const claim = async (oppName: string): Promise<void> => {
    if (claiming) return
    claiming = true
    if (abandonTimer) clearInterval(abandonTimer)
    abandonTimer = null
    notice.hidden = false
    notice.textContent = `${oppName} no ha vuelto: ganas por abandono.`
    try {
      await claimAbandon(id)
      await setPlaying(uid, false)
    } catch (err) {
      console.error('partida: no se pudo reclamar el abandono', err)
    }
    goResult()
  }

  leave.addEventListener('click', async () => {
    const ok = await confirmDialog('¿Abandonar la partida?', 'Si abandonas, la partida cuenta como derrota.', 'Abandonar', true)
    if (!ok || disposed || !session) return
    leave.disabled = true
    session.finish({ winner: 'opponent', reason: 'resign' })
  })

  const maybeStart = (): void => {
    if (started || disposed || !match || !users) return
    start(match, users)
  }

  const unMatch = watchMatch(id, (m) => {
    match = m
    if (!started) {
      // Ya terminada o ya reportada por mí: al resultado.
      if (m.status !== 'active' || uid in (m.reports ?? {})) {
        goResult()
        return
      }
      maybeStart()
      return
    }
    if (m.status === 'annulled') {
      // Anulada por el admin a mitad: ya no estoy jugando.
      void setPlaying(uid, false).catch((err) => console.error('partida: no se pudo actualizar la presencia', err))
      goResult()
      return
    }
    // El rival se ha rendido o ha reclamado mi abandono: se acepta su versión.
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const theirs = m.reports?.[oppUid]
    if (session && theirs && !(uid in m.reports) && (theirs.reason === 'resign' || theirs.reason === 'abandon')) {
      const winner = theirs.winner === uid ? 'me' : theirs.winner === 'draw' ? 'draw' : 'opponent'
      session.finish({ winner, reason: theirs.reason })
    }
  })
  const unUsers = watchUsers((list) => {
    if (users) return
    users = list
    maybeStart()
  })

  return () => {
    disposed = true
    unMatch()
    unUsers()
    unPresence?.()
    stopAbandonWatch()
    try {
      game?.destroy()
    } catch (err) {
      console.error('partida: error al cerrar el juego', err)
    }
    input?.destroy()
    session?.net.close()
  }
}
