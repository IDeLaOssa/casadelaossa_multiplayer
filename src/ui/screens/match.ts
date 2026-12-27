import type { GameInstance, InputSource, MatchResult, MatchSession } from '../../core/contracts'
import { claimAbandon, watchMatch } from '../../core/matches'
import { setPlaying, watchPresence, type PresenceState } from '../../core/presence'
import { createMatchSession } from '../../core/session'
import type { MatchDoc, UserDoc } from '../../core/types'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { createKeyboardMouseInput } from '../../input/keyboard-mouse'
import { gameName } from '../catalog'
import { watchChampion, withTrophy } from '../champion'
import { avatarThumb } from '../components/avatar-thumb'
import { createMatchMenu, type MatchMenu } from '../components/match-menu'
import { confirmDialog } from '../components/modal'
import { mountReactionsBar } from '../components/reactions-bar'
import { markVsSeen, shouldShowVs, showVs } from '../components/vs-screen'
import { h, type Cleanup } from '../dom'
import { navigate, routeHash } from '../router'

/** Tiempo que el rival puede estar desconectado antes de reclamar la victoria. */
export const ABANDON_MS = 30_000

/**
 * Juegos en tiempo real: margen desde que llega el final registrado por el rival
 * hasta ofrecer confirmarlo, por si mi propia partida termina sola (la
 * instantánea final aún viaja por la red).
 */
export const CONFIRM_DELAY_MS = 4000

export type MatchParams = { id: string; uid: string }

/** Marcador de goles «anfitrión-invitado» (1 o 2 cifras): cuadra si el ganador marcó más. */
export function goalsScoreFits(score: string, winner: 'host' | 'guest'): boolean {
  const sm = /^(\d{1,2})-(\d{1,2})$/.exec(score)
  if (!sm) return false
  const host = Number(sm[1])
  const guest = Number(sm[2])
  return winner === 'host' ? host > guest : guest > host
}

/**
 * Qué hacer con el reporte del rival mientras mi partida está en pantalla.
 * Solo se acepta sin jugar su rendición (me nombra ganador). Un abandono
 * reclamado contra mí no se concede: estoy conectado y la partida sigue; al
 * terminar reporto mi versión (si no coincide, queda en disputa). Así un
 * reporte falsificado desde la consola no me hace confirmar una derrota.
 */
export function opponentReportToAccept(m: MatchDoc, uid: string): MatchResult | null {
  if (m.status !== 'active' || uid in (m.reports ?? {})) return null
  const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
  const theirs = m.reports?.[oppUid]
  if (theirs && theirs.reason === 'resign' && theirs.winner === uid) return { winner: 'me', reason: 'resign' }
  return null
}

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
  let vsShown = false
  let playingMarked = false
  let vs: { cancel: () => void } | null = null
  let preloaded = false
  let gameMode: 'realtime' | 'turns' | null = null
  let confirmTimer: ReturnType<typeof setTimeout> | null = null
  let oppName = 'Tu rival'
  let unReactions: (() => void) | null = null
  let unChampion: (() => void) | null = null
  let menu: MatchMenu | null = null

  const status = h('p', { class: 'loading' }, 'Cargando la partida…')
  const head = h('div', { class: 'match-head', hidden: true })
  const notice = h('p', { class: 'match-notice', role: 'status', 'aria-live': 'polite', hidden: true })
  const confirmText = h('p', { class: 'match-confirm-text' })
  const confirmBtn = h('button', { class: 'btn btn-small', type: 'button' }, 'Confirmar')
  const confirmBox = h('div', { class: 'match-notice match-confirm', role: 'group', 'aria-label': 'Resultado del rival', hidden: true }, confirmText, confirmBtn)
  const stage = h('div', { class: 'match-stage' })
  const leave = h('button', { class: 'btn btn-ghost btn-small btn-leave', type: 'button', hidden: true }, 'Abandonar')
  const notices = h('div', { class: 'match-notices' }, notice, confirmBox)
  const main = h('main', { class: 'screen screen-match' }, head, notices, status, stage)
  container.replaceChildren(main)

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

  /**
   * Final normal registrado por el rival y aún sin reporte mío (juegos en tiempo real).
   * El marcador va con el anfitrión (players[0]) primero y tiene que cuadrar con el ganador
   * que dice (`checkScore` del juego; por defecto, goles «n-n»); si no, no se ofrece confirmarlo.
   */
  const confirmableReport = (m: MatchDoc): { winner: 'me' | 'opponent'; score: string } | null => {
    if (gameMode !== 'realtime' || m.status !== 'active' || uid in (m.reports ?? {})) return null
    const [hostUid, guestUid] = m.players
    const oppUid = hostUid === uid ? guestUid : hostUid
    const theirs = m.reports?.[oppUid]
    if (!theirs || theirs.reason !== 'normal' || typeof theirs.score !== 'string') return null
    const side = theirs.winner === hostUid ? 'host' : theirs.winner === guestUid ? 'guest' : null
    const fits = getGame(m.game)?.checkScore ?? goalsScoreFits
    if (side === null || !fits(theirs.score, side)) return null
    return { winner: theirs.winner === uid ? 'me' : 'opponent', score: theirs.score }
  }

  const hideConfirm = (): void => {
    if (confirmTimer) clearTimeout(confirmTimer)
    confirmTimer = null
    confirmBox.hidden = true
  }

  const showConfirm = (): void => {
    confirmTimer = null
    const r = match && confirmableReport(match)
    if (!r || disposed || leaving || claiming || !session) return
    confirmText.textContent =
      r.winner === 'me'
        ? `${oppName} dice que has ganado ${r.score}. ¿Confirmar el resultado?`
        : `${oppName} dice que ha ganado ${r.score}. ¿Confirmar el resultado?`
    confirmBox.hidden = false
    confirmBtn.onclick = () => {
      confirmBtn.disabled = true
      session?.finish({ winner: r.winner, score: r.score })
    }
  }

  const acceptOpponentReport = (m: MatchDoc): void => {
    if (!session) return
    const result = opponentReportToAccept(m, uid)
    if (result) {
      session.finish(result)
      return
    }
    // Ya he reportado yo: no hay nada que confirmar.
    if (uid in (m.reports ?? {})) hideConfirm()
    if (confirmableReport(m)) {
      // Puede que mi partida termine sola en unos segundos: entonces no hace falta preguntar.
      if (confirmTimer === null && confirmBox.hidden) confirmTimer = setTimeout(showConfirm, CONFIRM_DELAY_MS)
      return
    }
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const theirs = m.reports?.[oppUid]
    if (theirs && !(uid in (m.reports ?? {})) && !claiming) {
      // Su versión no se acepta sin jugar: al terminar se compara con la mía.
      notice.hidden = false
      notice.textContent = 'Tu rival ha dado la partida por terminada. Sigue jugando: si vuestros resultados no coinciden, decidirá el administrador.'
    }
  }

  const start = (m: MatchDoc, all: UserDoc[]): void => {
    started = true
    const me = all.find((u) => u.uid === uid)
    const oppUid = m.players[0] === uid ? m.players[1] : m.players[0]
    const opp = all.find((u) => u.uid === oppUid)
    const module = getGame(m.game)
    if (!me || !opp || !m.players.includes(uid)) {
      status.textContent = 'No juegas en esta partida.'
      status.append(' ', h('a', { class: 'link', href: '#/menu' }, 'Volver al menú'))
      return
    }
    if (!module) {
      status.textContent = `${gameName(m.game)} aún no está disponible.`
      return
    }
    // Lo que el juego carga de forma diferida (Phaser) se pide ya, durante el VS.
    if (!preloaded && module.preload) {
      preloaded = true
      module.preload().catch((err) => console.error('partida: no se pudo precargar el juego', err))
    }
    // «Jugando» desde que entramos (también durante el VS), para que los demás
    // no me vean libre en la cuenta atrás.
    if (!playingMarked) {
      playingMarked = true
      void setPlaying(uid, true).catch((err) => console.error('partida: no se pudo marcar "jugando"', err))
    }
    // Partida recién creada: primero el VS; el juego se monta cuando termina
    // (con la versión más reciente de la partida, por si cambió entretanto).
    if (!vsShown) {
      vsShown = true
      if (shouldShowVs(id, m.createdAt?.toMillis() ?? null, Date.now(), sessionStorage)) {
        markVsSeen(id, sessionStorage)
        const shown = showVs(container, { me, opp, game: m.game, options: module.resolveOptions?.(m.options ?? {}, id) ?? m.options })
        vs = shown
        void shown.done.then(() => {
          if (disposed) return
          const latest = match ?? m
          // Terminó o yo ya reporté durante el VS: al resultado, sin montar el juego.
          // (El reporte del rival no cuenta: su rendición se acepta al montar.)
          if (latest.status !== 'active' || uid in (latest.reports ?? {})) {
            // No llegó a montarse ninguna sesión que desmarque «jugando».
            void setPlaying(uid, false).catch((err) => console.error('partida: no se pudo actualizar la presencia', err))
            goResult()
            return
          }
          start(latest, all)
        })
        return
      }
    }
    status.hidden = true
    leave.hidden = false
    // Dónde salen las burbujas de reacciones y en qué va el botón 😀.
    let anchors: { me: HTMLElement; opp: HTMLElement }
    let reactionsHost: HTMLElement
    if (module.immersive) {
      // Pantalla completa: sin tarjetas ni VS; «Abandonar» pasa al menú y las burbujas salen de
      // dos puntos invisibles bajo el marcador.
      main.classList.add('is-immersive')
      menu = createMatchMenu({ title: gameName(m.game), leave })
      anchors = {
        me: h('div', { class: 'match-anchor match-me', 'aria-hidden': 'true' }),
        opp: h('div', { class: 'match-anchor match-opponent', 'aria-hidden': 'true' }),
      }
      main.append(menu.el, anchors.me, anchors.opp)
      reactionsHost = menu.slot
    } else {
      head.hidden = false
      const meCard = playerCard(me, m, 'me')
      const oppCard = playerCard(opp, m, 'opponent')
      const vsBox = h('div', { class: 'match-vs' }, h('span', { class: 'match-game' }, gameName(m.game)), h('span', { class: 'vs vs-blink' }, 'VS'), leave)
      head.replaceChildren(meCard, vsBox, oppCard)
      unChampion = watchChampion((c) => {
        meCard.querySelector('.match-player-name')!.textContent = withTrophy(me.name, me.uid, c)
        oppCard.querySelector('.match-player-name')!.textContent = withTrophy(opp.name, opp.uid, c)
      })
      anchors = { me: meCard, opp: oppCard }
      reactionsHost = vsBox
    }

    gameMode = module.mode
    oppName = opp.name
    input = createKeyboardMouseInput(stage)
    session = createMatchSession(id, me, opp, m, module.mode, input, () => goResult())
    if (session.reactions) {
      unReactions = mountReactionsBar({ host: reactionsHost, reactions: session.reactions, anchors, names: { me: me.name, opp: opp.name } })
    }
    try {
      game = module.mount(stage, session)
    } catch (err) {
      console.error('partida: el juego no se pudo montar', err)
      status.hidden = false
      status.textContent = 'El juego no se ha podido cargar. Recarga la página.'
    }
    // A pantalla completa no hay tarjetas: el trofeo va en los nombres que pinta el juego
    // (`data-player`), como marca que dibuja el CSS; el nombre no cambia.
    if (module.immersive) {
      unChampion = watchChampion((c) => {
        for (const [side, player] of [['me', me], ['opponent', opp]] as const) {
          stage.querySelectorAll(`[data-player="${side}"]`).forEach((e) => e.toggleAttribute('data-champion', c === player.uid))
        }
      })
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

    // El rival pudo rendirse antes de que montáramos la partida.
    acceptOpponentReport(m)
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
    // El rival se ha rendido: se acepta (solo eso; ver opponentReportToAccept).
    acceptOpponentReport(m)
  })
  const unUsers = watchUsers((list) => {
    if (users) return
    users = list
    maybeStart()
  })

  return () => {
    disposed = true
    if (confirmTimer) clearTimeout(confirmTimer)
    confirmTimer = null
    vs?.cancel()
    unMatch()
    unUsers()
    unPresence?.()
    unReactions?.()
    unChampion?.()
    stopAbandonWatch()
    try {
      game?.destroy()
    } catch (err) {
      console.error('partida: error al cerrar el juego', err)
    }
    input?.destroy()
    session?.net.close()
    menu?.destroy()
    main.classList.remove('is-immersive')
  }
}
