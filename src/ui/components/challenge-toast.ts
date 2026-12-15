import { acceptChallenge, declineChallenge, watchIncoming, type ChallengeWithId } from '../../core/challenges'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { challengeErrorMessage, gameName } from '../catalog'
import { h } from '../dom'
import { navigate, routeHash } from '../router'
import { avatarThumb } from './avatar-thumb'

export type ToastHandle = { setHidden(hidden: boolean): void; destroy(): void }

type Entry = { el: HTMLElement; count: HTMLElement; status: HTMLElement; challenge: ChallengeWithId; busy: boolean; error: boolean }

/**
 * Avisos de retos entrantes (abajo a la derecha) con Aceptar / Rechazar y
 * cuenta atrás. Los retos caducados (aunque nadie los marcara) no se muestran.
 */
export function mountChallengeToasts(host: HTMLElement, uid: string): ToastHandle {
  const region = h('section', { class: 'toasts', 'aria-label': 'Retos recibidos', 'aria-live': 'polite' })
  host.append(region)
  const users = new Map<string, UserDoc>()
  const entries = new Map<string, Entry>()
  let latest: ChallengeWithId[] = []
  let destroyed = false

  const nameOf = (id: string): string => users.get(id)?.name ?? 'Un amigo'

  const remove = (id: string): void => {
    entries.get(id)?.el.remove()
    entries.delete(id)
  }

  const build = (c: ChallengeWithId): Entry => {
    const count = h('span', { class: 'countdown' }, '30')
    const status = h('p', { class: 'toast-status', role: 'status' })
    const accept = h('button', { class: 'btn btn-primary btn-small', type: 'button' }, 'Aceptar')
    const decline = h('button', { class: 'btn btn-ghost btn-small', type: 'button' }, 'Rechazar')
    const from = users.get(c.from)
    const el = h(
      'article',
      { class: 'toast', 'data-challenge': c.id },
      from ? avatarThumb(from, 44) : h('span', { class: 'thumb thumb-initial', style: '--s:44px' }, '?'),
      h(
        'div',
        { class: 'toast-main' },
        h('p', { class: 'toast-title' }, h('strong', {}, nameOf(c.from)), ` te reta a ${gameName(c.game)}`),
        h('p', { class: 'toast-time' }, 'Caduca en ', count, ' s'),
        status,
        h('div', { class: 'toast-actions' }, decline, accept),
      ),
    )
    const entry: Entry = { el, count, status, challenge: c, busy: false, error: false }
    accept.addEventListener('click', async () => {
      entry.busy = true
      accept.disabled = decline.disabled = true
      status.textContent = 'Entrando…'
      try {
        const mid = await acceptChallenge(c.id)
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
      }
    }
    for (const e of entries.values()) {
      const left = Math.max(0, Math.ceil(((e.challenge.expiresAt?.toMillis() ?? 0) - now) / 1000))
      e.count.textContent = String(left)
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
      region.remove()
    },
  }
}
