// Tarjeta del torneo en el menú: inscripción, mi cruce (retar, plazo) y
// enlace al cuadro. Sin torneo abierto (o cancelado/terminado) no se ve.

import { watchMatch } from '../../core/matches'
import type { PresenceState } from '../../core/presence'
import { roundName, roundsOf } from '../../core/tournament-bracket'
import {
  advanceByDeadline,
  advanceByRace,
  joinTournament,
  leaveTournament,
  tournamentChallengeOptions,
  watchEntries,
  watchOpenTournament,
  watchSlots,
  type SlotWithId,
  type TournamentWithId,
} from '../../core/tournaments'
import type { EntryDoc, MatchDoc, UserDoc } from '../../core/types'
import { watchChampion, withTrophy } from '../champion'
import { h } from '../dom'
import { routeHash } from '../router'
import { abandonPendingBy, deadlineText, isReplayable, matchWinner } from '../tournament-view'
import { trophyIcon } from './game-icon'
import { startChallengeFlow } from './outgoing-challenge'

export { deadlineText } from '../tournament-view'

export type TournamentCardParams = {
  uid: string
  users: UserDoc[]
  presence?: Record<string, PresenceState>
  /** Con una partida a medias no se puede retar. */
  busy?: boolean
}

export type TournamentCardHandle = {
  update(p: Partial<Omit<TournamentCardParams, 'uid'>>): void
  destroy(): void
}

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'
const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Mi cruce actual: el de ronda más alta en el que estoy y que aún no tiene ganador. */
function mySlot(slots: SlotWithId[], uid: string): SlotWithId | null {
  let best: SlotWithId | null = null
  for (const s of slots) {
    if (s.winner !== null || (s.a !== uid && s.b !== uid)) continue
    if (!best || s.round > best.round) best = s
  }
  return best
}

export function mountTournamentCard(el: HTMLElement, params: TournamentCardParams): TournamentCardHandle {
  const { uid } = params
  let users = params.users
  let presence = params.presence ?? {}
  let busy = params.busy ?? false
  let destroyed = false

  let tour: TournamentWithId | null = null
  /** Clave id:estado del torneo al que están enganchadas las escuchas. */
  let watchingKey: string | null = null
  let entries: EntryDoc[] = []
  let slots: SlotWithId[] = []
  let gotSlots = false
  let unSub: (() => void) | null = null

  let matchId: string | null = null
  let match: MatchDoc | null = null
  let unMatch: (() => void) | null = null
  /** Cruces (tid/sid/partida) para los que ya se pidió el avance. */
  const advanced = new Set<string>()

  let closeFlow: (() => void) | null = null
  let working = false
  let status = ''
  let champion: string | null = null

  const nameOf = (u: string): string => {
    const name = users.find((x) => x.uid === u)?.name
    return name === undefined ? '…' : withTrophy(name, u, champion)
  }

  const stopMatch = (): void => {
    unMatch?.()
    unMatch = null
    matchId = null
    match = null
  }
  const stopSub = (): void => {
    unSub?.()
    unSub = null
    watchingKey = null
    entries = []
    slots = []
    gotSlots = false
    stopMatch()
  }

  /** Engancha (o suelta) la partida anotada en mi cruce. */
  const followMatch = (id: string | null): void => {
    if (id === matchId) return
    stopMatch()
    if (!id) return
    matchId = id
    const myId = id
    unMatch = watchMatch(id, (m) => {
      if (destroyed || matchId !== myId) return
      match = m
      paint()
    })
  }

  const run = (job: () => Promise<void>, failText: string): void => {
    if (working) return
    working = true
    status = ''
    paint()
    job()
      .catch((err) => {
        console.error('torneo:', failText, err)
        status = failText
      })
      .finally(() => {
        working = false
        if (!destroyed) paint()
      })
  }

  const viewLink = (t: TournamentWithId): HTMLElement =>
    h('a', { class: 'btn btn-ghost btn-small tc-view', href: routeHash('torneo', { id: t.id }) }, 'Ver cuadro')

  const paintSignup = (t: TournamentWithId): Node[] => {
    const joined = entries.some((e) => e.uid === uid)
    const btn = h('button', { class: 'btn btn-primary btn-small', type: 'button', disabled: working }, joined ? 'Me borro' : 'Me apunto')
    btn.addEventListener('click', () =>
      run(() => (joined ? leaveTournament(t.id) : joinTournament(t.id)), joined ? 'No se ha podido borrar.' : 'No se ha podido apuntar.'),
    )
    const n = entries.length
    const until = t.signupUntil?.toDate ? dateFmt.format(t.signupUntil.toDate()) : ''
    return [
      h('h2', { class: 'tc-title' }, t.name),
      h('p', { class: 'tc-sub' }, `Inscripción abierta${until ? ` hasta el ${until}` : ''} · ${n} inscrito${n === 1 ? '' : 's'}`),
      n > 0 ? h('p', { class: 'tc-entries' }, entries.map((e) => nameOf(e.uid)).join(', ')) : null,
      h('div', { class: 'tc-actions' }, btn, viewLink(t)),
    ].filter((x): x is NonNullable<typeof x> => x !== null)
  }

  const paintRunning = (t: TournamentWithId): Node[] => {
    const s = gotSlots && t.size ? mySlot(slots, uid) : null
    followMatch(s?.matchId ?? null)
    if (!s || !t.size) {
      return [h('h2', { class: 'tc-title' }, t.name), h('p', { class: 'tc-sub' }, 'Torneo en juego'), h('div', { class: 'tc-actions' }, viewLink(t))]
    }
    const round = roundName(s.round, roundsOf(t.size))
    const rival = s.a === uid ? s.b : s.a
    if (!rival) {
      return [h('h2', { class: 'tc-title' }, `${t.name} · ${round}: esperando a tu rival`), h('div', { class: 'tc-actions' }, viewLink(t))]
    }
    const deadline = s.deadline?.toMillis() ?? null
    const left = deadline === null ? '' : ` · ${deadlineText(deadline)}`
    const expired = deadline !== null && deadline <= Date.now()
    const title = h('h2', { class: 'tc-title' }, `${t.name} · ${round}: te toca contra ${nameOf(rival)}${left}`)

    // Partida anotada: null = ninguna; undefined = aún cargando.
    const m: MatchDoc | null | undefined = s.matchId ? (match ?? undefined) : null
    const w = m ? matchWinner(m) : null
    if (m && w && w !== 'draw' && (w === s.a || w === s.b)) {
      const key = `${t.id}/${s.id}/${s.matchId}`
      if (!advanced.has(key)) {
        advanced.add(key)
        advanceByRace(t.id, s.id).catch((err) => console.error('torneo: no se pudo avanzar el cruce', err))
      }
    }
    const free = m === null || (m !== undefined && isReplayable(m))
    const lines: Node[] = []
    if (m) {
      const confirmer = abandonPendingBy(m)
      if (confirmer) lines.push(h('p', { class: 'tc-sub' }, `Esperando a que ${nameOf(confirmer)} confirme el abandono · el admin puede decidir`))
      else if (m.status === 'active') lines.push(h('p', { class: 'tc-sub' }, 'Carrera en curso'))
      else if (m.status === 'disputed') lines.push(h('p', { class: 'tc-sub' }, 'Resultado en disputa · el admin puede decidir'))
      else if (!free) lines.push(h('p', { class: 'tc-sub' }, 'Carrera terminada · actualizando el cuadro…'))
    }

    const actions: Node[] = []
    if (free) {
      const state = presence[rival] ?? 'offline'
      if (state === 'online') {
        const retar = h('button', { class: 'btn btn-amber btn-small', type: 'button', disabled: busy, title: busy ? BUSY_TITLE : null }, 'Retar')
        retar.addEventListener('click', () => {
          closeFlow?.()
          const opp = users.find((u) => u.uid === rival) ?? { uid: rival, name: '…' }
          closeFlow = startChallengeFlow({ me: uid, opponent: opp, game: 'racing', options: tournamentChallengeOptions(t.id, s) })
        })
        actions.push(retar)
      } else {
        actions.push(h('span', { class: 'tc-offline' }, state === 'playing' ? `${nameOf(rival)} está jugando` : `${nameOf(rival)} no está conectado`))
      }
      if (expired) {
        const pass = h('button', { class: 'btn btn-primary btn-small', type: 'button', disabled: working }, 'Pasar por plazo')
        pass.addEventListener('click', () => run(() => advanceByDeadline(t.id, s.id), 'No se ha podido pasar por plazo.'))
        actions.push(pass)
      }
    }
    actions.push(viewLink(t))
    return [title, ...lines, h('div', { class: 'tc-actions' }, ...actions)]
  }

  const paint = (): void => {
    if (destroyed) return
    const t = tour
    if (!t || (t.status !== 'signup' && t.status !== 'running')) {
      el.hidden = true
      el.replaceChildren()
      return
    }
    el.hidden = false
    const body = t.status === 'signup' ? paintSignup(t) : paintRunning(t)
    el.replaceChildren(
      h(
        'section',
        { class: 'tournament-card', 'aria-label': 'Torneo' },
        h('span', { class: 'tc-cup' }, trophyIcon(40)),
        h('div', { class: 'tc-body' }, ...body),
        status ? h('p', { class: 'form-status', role: 'status' }, status) : null,
      ),
    )
  }

  const onTournament = (t: TournamentWithId | null): void => {
    if (destroyed) return
    tour = t
    const key = t ? `${t.id}:${t.status}` : null
    if (key !== watchingKey) {
      stopSub()
      status = ''
      if (t && (t.status === 'signup' || t.status === 'running')) {
        watchingKey = key
        const tid = t.id
        const mine = (): boolean => !destroyed && watchingKey === key && tour?.id === tid
        unSub =
          t.status === 'signup'
            ? watchEntries(tid, (list) => {
                if (!mine()) return
                entries = list
                paint()
              })
            : watchSlots(tid, (list) => {
                if (!mine()) return
                slots = list
                gotSlots = true
                paint()
              })
      }
    }
    paint()
  }

  el.hidden = true
  const unOpen = watchOpenTournament(onTournament)
  const unChampion = watchChampion((c) => {
    if (c === champion) return
    champion = c
    paint()
  })
  // Los textos del plazo cambian con el tiempo.
  const ticker = setInterval(paint, 60_000)

  return {
    update(p) {
      if (p.users) users = p.users
      if (p.presence) presence = p.presence
      if (p.busy !== undefined) busy = p.busy
      paint()
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      clearInterval(ticker)
      unOpen()
      unChampion()
      unSub?.()
      unMatch?.()
      closeFlow?.()
    },
  }
}
