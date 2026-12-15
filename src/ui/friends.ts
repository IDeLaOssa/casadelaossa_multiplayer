import type { PresenceState } from '../core/presence'
import type { UserDoc } from '../core/types'

export type Friend = { user: UserDoc; state: PresenceState }

const ORDER: Record<PresenceState, number> = { online: 0, playing: 1, offline: 2 }

/** Amigos (sin mí) ordenados: conectado y libre → jugando → desconectado, y después por nombre. */
export function sortFriends(users: UserDoc[], presence: Record<string, PresenceState>, myUid: string): Friend[] {
  return users
    .filter((u) => u.uid !== myUid)
    .map((user) => ({ user, state: presence[user.uid] ?? 'offline' }))
    .sort(
      (a, b) =>
        ORDER[a.state] - ORDER[b.state] ||
        a.user.name.localeCompare(b.user.name, 'es', { sensitivity: 'base' }) ||
        a.user.uid.localeCompare(b.user.uid),
    )
}
