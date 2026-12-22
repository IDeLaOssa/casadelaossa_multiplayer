// Pantalla del cuadro (#/torneo/<id>): rondas en columnas, cada cruce con sus
// dos jugadores, circuito y estado. También para torneos terminados o cancelados.

import { roundName, roundsOf } from '../../core/tournament-bracket'
import { watchEntries, watchSlots, watchTournament, type SlotWithId, type TournamentWithId } from '../../core/tournaments'
import type { EntryDoc, UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { watchChampion, withTrophy } from '../champion'
import { avatarThumb } from '../components/avatar-thumb'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'
import { HOW_TEXT, circuitName, deadlineText } from '../tournament-view'

export type TournamentParams = { tid: string; uid: string }

export function mountTournament(container: HTMLElement, params: TournamentParams): Cleanup {
  const { tid, uid } = params
  let disposed = false
  /** undefined = cargando; null = no existe. */
  let tour: TournamentWithId | null | undefined
  let slots: SlotWithId[] = []
  let entries: EntryDoc[] = []
  const users = new Map<string, UserDoc>()
  let champion: string | null = null

  const title = h('h1', { class: 'tb-title' }, 'Torneo')
  const status = h('p', { class: 'tb-status', role: 'status', 'aria-live': 'polite' }, 'Cargando…')
  const entriesBox = h('section', { class: 'tb-entries', hidden: true })
  const rounds = h('div', { class: 'tb-rounds' })
  container.replaceChildren(
    h('main', { class: 'screen screen-tournament' }, h('header', { class: 'tb-head' }, title, status), entriesBox, rounds),
  )

  const nameOf = (u: string): string => users.get(u)?.name ?? '…'

  const player = (p: string | null, s: SlotWithId): HTMLElement => {
    if (!p) return h('div', { class: 'tb-player is-empty' }, h('span', { class: 'thumb thumb-initial', style: '--s:28px', 'aria-hidden': 'true' }), h('span', { class: 'tb-name' }, '—'))
    const u = users.get(p)
    // La copa marca al ganador de este torneo; sin ella, el 🏆 del campeón vigente.
    const cup = tour?.champion === p && s.winner === p && s.round === roundsOf(tour.size ?? 2) - 1
    const cls = ['tb-player', s.winner === p ? 'is-winner' : '', s.winner && s.winner !== p ? 'is-loser' : '', p === uid ? 'is-me' : '']
    return h(
      'div',
      { class: cls.filter(Boolean).join(' ') },
      u ? avatarThumb(u, 28) : h('span', { class: 'thumb thumb-initial', style: '--s:28px', 'aria-hidden': 'true' }, '?'),
      h('span', { class: 'tb-name' }, cup ? nameOf(p) : withTrophy(nameOf(p), p, champion)),
      cup ? h('span', { class: 'tb-cup' }, ' 🏆') : null,
    )
  }

  const stateOf = (s: SlotWithId): string => {
    if (s.winner) return s.how ? HOW_TEXT[s.how] : 'decidido'
    if (s.a && s.b) return s.deadline ? deadlineText(s.deadline.toMillis()) : 'pendiente'
    return 'esperando'
  }

  const paintSlot = (s: SlotWithId): HTMLElement =>
    h(
      'li',
      { class: `tb-slot${s.a === uid || s.b === uid ? ' is-mine' : ''}${s.winner ? ' is-done' : ''}`, 'data-slot': s.id },
      player(s.a, s),
      player(s.b, s),
      h('p', { class: 'tb-meta' }, h('span', { class: 'tb-circuit' }, circuitName(s.circuit)), ' · ', h('span', { class: 'tb-state' }, stateOf(s))),
    )

  const paint = (): void => {
    if (disposed) return
    const t = tour
    if (t === undefined) return
    if (t === null) {
      title.textContent = 'Torneo'
      status.replaceChildren('No se ha encontrado el torneo. ', h('a', { class: 'link', href: routeHash('menu') }, 'Volver al menú'))
      entriesBox.hidden = true
      rounds.replaceChildren()
      return
    }
    title.textContent = t.name
    const n = entries.length
    status.textContent =
      t.status === 'signup'
        ? `Inscripción abierta · ${n} inscrito${n === 1 ? '' : 's'}`
        : t.status === 'running'
          ? 'En juego'
          : t.status === 'finished'
            ? `Campeón: ${t.champion ? nameOf(t.champion) : '…'} 🏆`
            : 'Cancelado'

    entriesBox.hidden = t.status !== 'signup'
    if (t.status === 'signup') {
      entriesBox.replaceChildren(
        h('h2', {}, 'Inscritos'),
        n === 0
          ? h('p', { class: 'fine' }, 'Aún no se ha apuntado nadie.')
          : h('ul', { class: 'tb-entry-list' }, ...entries.map((e) => {
            const u = users.get(e.uid)
            return h('li', { class: 'tb-player' }, u ? avatarThumb(u, 28) : null, h('span', { class: 'tb-name' }, withTrophy(nameOf(e.uid), e.uid, champion)))
          })),
      )
    }

    if (!t.size || slots.length === 0) {
      rounds.replaceChildren()
      return
    }
    const total = roundsOf(t.size)
    const cols: HTMLElement[] = []
    for (let r = 0; r < total; r++) {
      const list = slots.filter((s) => s.round === r).sort((x, y) => x.index - y.index)
      cols.push(
        h(
          'section',
          { class: 'tb-round', style: `--round:${r}` },
          h('h2', {}, roundName(r, total)),
          h('ol', { class: 'tb-slots' }, ...list.map(paintSlot)),
        ),
      )
    }
    rounds.replaceChildren(...cols)
  }

  const unTour = watchTournament(tid, (t) => {
    tour = t
    paint()
  })
  const unSlots = watchSlots(tid, (list) => {
    slots = list
    paint()
  })
  const unEntries = watchEntries(tid, (list) => {
    entries = list
    paint()
  })
  const unChampion = watchChampion((c) => {
    champion = c
    paint()
  })
  const unUsers = watchUsers((list) => {
    users.clear()
    for (const u of list) users.set(u.uid, u)
    paint()
  })
  // Los días restantes cambian con el tiempo.
  const ticker = setInterval(paint, 60_000)

  return () => {
    if (disposed) return
    disposed = true
    clearInterval(ticker)
    unTour()
    unSlots()
    unEntries()
    unUsers()
    unChampion()
  }
}
