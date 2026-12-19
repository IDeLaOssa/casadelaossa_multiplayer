import { acceptChallenge, declineChallenge, watchIncoming, type ChallengeWithId } from '../../core/challenges'
import { watchPresence, type PresenceState } from '../../core/presence'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { challengeErrorMessage, gameName } from '../catalog'
import { h } from '../dom'
import { navigate, routeHash } from '../router'
import { avatarThumb } from './avatar-thumb'
import { cardsChoice } from './option-summary'

export type ToastHandle = { setHidden(hidden: boolean): void; destroy(): void }

type Entry = {
  el: HTMLElement
  status: HTMLElement
  accept: HTMLButtonElement
  challenge: ChallengeWithId
  busy: boolean
  error: boolean
}

const mmss = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

const OFFLINE_TEXT = 'Tu rival se ha desconectado'

/**
 * Avisos de retos entrantes (abajo a la derecha) con Aceptar / Rechazar y
 * cuenta atrás. Los retos caducados (aunque nadie los marcara) no se muestran.
 * Si el retador se desconecta, Aceptar se desactiva: aceptarlo le haría
 * perder por abandono sin jugar.
 */
export function mountChallengeToasts(host: HTMLElement, uid: string): ToastHandle {
  const region = h('section', { class: 'toasts', 'aria-label': 'Retos recibidos', 'aria-live': 'polite' })
  host.append(region)
  const users = new Map<string, UserDoc>()
  const entries = new Map<string, Entry>()
  let latest: ChallengeWithId[] = []
  let destroyed = false
  /** null hasta la primera lectura de presencia (mientras, no se bloquea). */
  let presence: Record<string, PresenceState> | null = null

  const isOnline = (id: string): boolean => presence === null || (presence[id] ?? 'offline') !== 'offline'

  const paintPresence = (e: Entry): void => {
    if (e.busy || e.error) return
    const online = isOnline(e.challenge.from)
    e.accept.disabled = !online
    e.status.textContent = online ? '' : OFFLINE_TEXT
  }

  const nameOf = (id: string): string => users.get(id)?.name ?? 'Un amigo'

  const remove = (id: string): void => {
    entries.get(id)?.el.remove()
    entries.delete(id)
  }

  const build = (c: ChallengeWithId): Entry => {
    const status = h('p', { class: 'toast-status', role: 'status' })
    const accept = h('button', { class: 'btn-green toast-accept', type: 'button' }, 'ACEPTAR · 00:30')
    const decline = h('button', { class: 'btn btn-ghost btn-small toast-decline', type: 'button' }, 'Rechazar')
    const from = users.get(c.from)
    const who = nameOf(c.from).toUpperCase()
    const picked = cardsChoice(c.game, c.options)
    const el = h(
      'article',
      { class: 'toast toast-board', 'data-challenge': c.id },
      h('p', { class: 'toast-title' }, `RETO DE ${who} · ${gameName(c.game).toUpperCase()}`),
      picked ? h('div', { class: 'toast-option' }, picked.preview?.({ animate: false, px: 56 }), h('span', {}, picked.label)) : null,
      h(
        'div',
        { class: 'toast-vs' },
        from ? avatarThumb(from, 44) : h('span', { class: 'thumb thumb-initial', style: '--s:44px' }, '?'),
        h('span', { class: 'toast-name' }, who),
        h('span', { class: 'vs-blink' }, 'VS'),
        h('span', { class: 'toast-name' }, 'TÚ'),
      ),
      status,
      h('div', { class: 'toast-actions' }, decline, accept),
    )
    const entry: Entry = { el, status, accept, challenge: c, busy: false, error: false }
    accept.addEventListener('click', async () => {
      if (!isOnline(c.from)) return paintPresence(entry)
      entry.busy = true
      accept.disabled = decline.disabled = true
      status.textContent = 'Entrando…'
      try {
        const mid = await acceptChallenge(c.id, undefined, { challengerOnline: isOnline })
        remove(c.id)
        navigate(routeHash('match', { id: mid }))
      } catch (err) {
        console.error('reto: no se pudo aceptar', err)
        entry.error = true
        status.textContent = challengeErrorMessage(err)
        decline.textContent = 'Cerrar'
        decline.disabled = false
        entry.busy = false
      }
    })
    decline.addEventListener('click', async () => {
      if (entry.error) {
        remove(c.id)
        return
      }
      entry.busy = true
      accept.disabled = decline.disabled = true
      try {
        await declineChallenge(c.id)
      } catch (err) {
        console.error('reto: no se pudo rechazar', err)
      }
      remove(c.id)
    })
    return entry
  }

  const sync = (): void => {
    if (destroyed) return
    const now = Date.now()
    const live = latest.filter((c) => (c.expiresAt?.toMillis() ?? 0) > now)
    const liveIds = new Set(live.map((c) => c.id))
    for (const [id, e] of entries) {
      // Si falló al aceptar, el aviso se queda con el error hasta que lo cierre.
      if (!liveIds.has(id) && !e.busy && !e.error) remove(id)
    }
    for (const c of live) {
      if (!entries.has(c.id)) {
        const e = build(c)
        entries.set(c.id, e)
        region.append(e.el)
        paintPresence(e)
      }
    }
    for (const e of entries.values()) {
      const left = Math.max(0, Math.ceil(((e.challenge.expiresAt?.toMillis() ?? 0) - now) / 1000))
      e.accept.textContent = `ACEPTAR · ${mmss(left)}`
    }
  }

  const unIncoming = watchIncoming(uid, (list) => {
    latest = list
    sync()
  })
  const unUsers = watchUsers((list) => {
    const before = users.size
    for (const u of list) users.set(u.uid, u)
    if (before === 0) {
      // Los avisos pintados antes de tener los nombres se rehacen.
      for (const [id, e] of entries) if (!e.busy && !e.error) remove(id)
      sync()
    }
  })
  const unPresence = watchPresence((m) => {
    presence = m
    for (const e of entries.values()) paintPresence(e)
  })
  const ticker = setInterval(sync, 500)

  return {
    setHidden(hidden: boolean) {
      region.hidden = hidden
    },
    destroy() {
      destroyed = true
      clearInterval(ticker)
      unIncoming()
      unUsers()
      unPresence()
      region.remove()
    },
  }
}
