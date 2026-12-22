// Sección «Torneo» de la pantalla de admin: crear, cerrar y sortear, fijar
// ganador de un cruce y cancelar.

import { roundName, roundsOf } from '../../core/tournament-bracket'
import {
  adminSetWinner,
  cancelTournament,
  closeAndDraw,
  createTournament,
  watchEntries,
  watchOpenTournament,
  watchSlots,
  type SlotWithId,
  type TournamentWithId,
} from '../../core/tournaments'
import type { EntryDoc } from '../../core/types'
import { confirmDialog } from '../components/modal'
import { h } from '../dom'
import { routeHash } from '../router'

const ERRORS: Record<string, string> = {
  'tournament-open': 'Ya hay un torneo abierto.',
  'invalid-tournament': 'Revisa el nombre (hasta 60 letras) y los días.',
  'not-enough-entrants': 'Hacen falta al menos 2 inscritos.',
  'tournament-not-signup': 'La inscripción ya está cerrada.',
  'slot-decided': 'Ese cruce ya está decidido.',
}
const errorText = (err: unknown, fallback: string): string =>
  (err instanceof Error && ERRORS[err.message]) || fallback

export type AdminTournamentHandle = { repaint(): void; destroy(): void }

export function mountAdminTournament(el: HTMLElement, p: { nameOf: (uid: string) => string }): AdminTournamentHandle {
  let destroyed = false
  let tour: TournamentWithId | null | undefined
  let key: string | null = null
  let entries: EntryDoc[] = []
  let slots: SlotWithId[] = []
  let unSub: (() => void) | null = null
  /** Cruce en el que se está eligiendo ganador. */
  let picking: string | null = null
  let busy = false
  let status = ''

  // El formulario de crear se conserva entre repintados (no pierde lo escrito).
  const nameInput = h('input', { class: 'text-input', name: 'name', maxlength: 60, placeholder: 'Copa de Navidad', required: true })
  const signupInput = h('input', { class: 'text-input input-num', name: 'signupDays', type: 'number', min: 1, max: 30, value: 2 })
  const roundInput = h('input', { class: 'text-input input-num', name: 'roundDays', type: 'number', min: 1, max: 14, value: 3 })
  const createBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Crear torneo')
  const form = h(
    'form',
    { class: 'admin-form' },
    h('label', { class: 'legend' }, 'Nombre', nameInput),
    h('label', { class: 'field-inline' }, h('span', {}, 'Días de inscripción'), signupInput),
    h('label', { class: 'field-inline' }, h('span', {}, 'Días por ronda'), roundInput),
    h('div', { class: 'row-actions' }, createBtn),
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    act(() => createTournament(nameInput.value, Number(signupInput.value), Number(roundInput.value)), 'No se ha podido crear el torneo.', () => {
      nameInput.value = ''
    })
  })

  const act = (job: () => Promise<unknown>, fail: string, ok?: () => void): void => {
    if (busy) return
    busy = true
    status = 'Guardando…'
    paint()
    job()
      .then(() => {
        status = ''
        ok?.()
      })
      .catch((err) => {
        console.error('admin torneo:', err)
        status = errorText(err, fail)
      })
      .finally(() => {
        busy = false
        paint()
      })
  }

  const confirmThen = async (title: string, text: string, ok: string, job: () => Promise<unknown>, fail: string, danger = false): Promise<void> => {
    if (!(await confirmDialog(title, text, ok, danger)) || destroyed) return
    act(job, fail)
  }

  const cancelBtn = (t: TournamentWithId): HTMLButtonElement => {
    const b = h('button', { class: 'btn btn-ghost btn-small', type: 'button', disabled: busy }, 'Cancelar torneo')
    b.addEventListener('click', () =>
      void confirmThen('¿Cancelar el torneo?', `${t.name} se cierra sin campeón. No se puede deshacer.`, 'Cancelar torneo', () => cancelTournament(t.id), 'No se ha podido cancelar.', true),
    )
    return b
  }
  const viewLink = (t: TournamentWithId): HTMLElement => h('a', { class: 'btn btn-ghost btn-small', href: routeHash('torneo', { id: t.id }) }, 'Ver cuadro')

  const paintSignup = (t: TournamentWithId): Node[] => {
    const n = entries.length
    const draw = h('button', { class: 'btn btn-primary btn-small', type: 'button', disabled: busy || n < 2 }, 'Cerrar inscripción y sortear')
    draw.addEventListener('click', () =>
      void confirmThen('¿Cerrar la inscripción y sortear?', `${n} inscritos. Se crea el cuadro y empieza la primera ronda.`, 'Sortear', () => closeAndDraw(t.id), 'No se ha podido sortear.'),
    )
    return [
      h('h3', {}, `${t.name} · inscripción abierta`),
      h('p', { class: 'fine' }, `${n} inscrito${n === 1 ? '' : 's'}${n < 2 ? ' · hacen falta al menos 2 para sortear' : ''}`),
      n > 0 ? h('ul', { class: 'claims' }, ...entries.map((e) => h('li', {}, p.nameOf(e.uid)))) : null,
      h('div', { class: 'row-actions' }, draw, cancelBtn(t), viewLink(t)),
    ].filter((x): x is NonNullable<typeof x> => x !== null)
  }

  const paintRunning = (t: TournamentWithId): Node[] => {
    const total = t.size ? roundsOf(t.size) : 1
    const pending = slots.filter((s) => s.winner === null && s.a !== null && s.b !== null)
    const items = pending.map((s) => {
      const a = s.a!
      const b = s.b!
      const label = `${roundName(s.round, total)} · ${p.nameOf(a)} contra ${p.nameOf(b)}`
      const row = h('div', { class: 'row-actions' })
      if (picking === s.id) {
        for (const w of [a, b]) {
          const pick = h('button', { class: 'btn btn-primary btn-small', type: 'button', disabled: busy }, p.nameOf(w))
          pick.addEventListener('click', () =>
            void confirmThen(`¿Fijar a ${p.nameOf(w)} como ganador?`, `${label}.`, 'Fijar ganador', async () => {
              await adminSetWinner(t.id, s.id, w)
              picking = null
            }, 'No se ha podido fijar el ganador.'),
          )
          row.append(pick)
        }
        const back = h('button', { class: 'btn btn-ghost btn-small', type: 'button' }, 'Volver')
        back.addEventListener('click', () => {
          picking = null
          paint()
        })
        row.append(back)
      } else {
        const fix = h('button', { class: 'btn btn-ghost btn-small', type: 'button', disabled: busy }, 'Fijar ganador')
        fix.addEventListener('click', () => {
          picking = s.id
          paint()
        })
        row.append(fix)
      }
      return h('article', { class: 'dispute', 'data-slot': s.id }, h('h3', {}, label), row)
    })
    return [
      h('h3', {}, `${t.name} · en juego`),
      pending.length === 0 ? h('p', { class: 'fine' }, 'No hay cruces pendientes.') : h('div', { class: 'disputes' }, ...items),
      h('div', { class: 'row-actions' }, cancelBtn(t), viewLink(t)),
    ]
  }

  const paint = (): void => {
    if (destroyed) return
    const t = tour
    const body: Node[] =
      t === undefined
        ? [h('p', { class: 'fine' }, 'Cargando…')]
        : t === null
          ? [h('p', { class: 'fine' }, 'No hay ningún torneo abierto. Crea uno de carreras:'), form]
          : t.status === 'signup'
            ? paintSignup(t)
            : paintRunning(t)
    createBtn.disabled = busy
    el.replaceChildren(...body, h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' }, status))
  }

  const unOpen = watchOpenTournament((t) => {
    if (destroyed) return
    tour = t
    const k = t ? `${t.id}:${t.status}` : null
    if (k !== key) {
      unSub?.()
      unSub = null
      key = k
      entries = []
      slots = []
      picking = null
      if (t) {
        const mine = (): boolean => !destroyed && key === k
        unSub = t.status === 'signup'
          ? watchEntries(t.id, (l) => {
            if (!mine()) return
            entries = l
            paint()
          })
          : watchSlots(t.id, (l) => {
            if (!mine()) return
            slots = l
            paint()
          })
      }
    }
    paint()
  })
  paint()

  return {
    repaint: paint,
    destroy() {
      destroyed = true
      unOpen()
      unSub?.()
    },
  }
}
