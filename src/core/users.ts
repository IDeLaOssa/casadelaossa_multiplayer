import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore'
import type { GameId } from './contracts'
import { DEFAULT_RATING, globalRating } from './elo'
import { listenError } from './listen-error'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import type { Avatar, Rating, UserDoc } from './types'

/** Crea el perfil la primera vez; si ya existe lo devuelve tal cual (sin resetear nada). */
export async function ensureUserDoc(
  user: { uid: string; displayName: string | null; photoURL: string | null },
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<UserDoc> {
  const ref = doc(fb.db, 'users', user.uid)
  return runTransaction(fb.db, async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists()) return snap.data() as UserDoc
    const fresh = {
      uid: user.uid,
      name: user.displayName ?? 'Jugador',
      photoURL: user.photoURL ?? null,
      avatar: null,
      ratings: {},
      lastMatchId: null,
      createdAt: serverTimestamp(),
    }
    tx.set(ref, fresh)
    return fresh as unknown as UserDoc
  }).then(async (u) => (u.createdAt && typeof u.createdAt.toMillis === 'function' ? u : ((await getDoc(ref)).data() as UserDoc)))
}

/** Guarda el avatar (el primero o un cambio). En transacción: sin conexión falla en vez de quedarse esperando. */
export async function saveAvatar(
  uid: string,
  avatar: Avatar,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<void> {
  const ref = doc(fb.db, 'users', uid)
  await runTransaction(fb.db, async (tx) => {
    await tx.get(ref)
    tx.update(ref, { avatar })
  })
}

export function watchUsers(
  cb: (users: UserDoc[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
  onError?: () => void,
): () => void {
  const log = listenError('usuarios')
  return onSnapshot(
    collection(fb.db, 'users'),
    (snap) => {
      cb(snap.docs.map((d) => d.data() as UserDoc))
    },
    (err) => {
      log(err)
      onError?.()
    },
  )
}

export function ratingOf(u: UserDoc, g: GameId): Rating {
  return u.ratings?.[g] ?? DEFAULT_RATING
}

export type RankingRow = { user: UserDoc; value: number | null; rating?: Rating }

/** Orden descendente por ELO; quien no tiene valor (sin clasificar) va al final. */
export function rankings(users: UserDoc[], g: GameId | 'global'): RankingRow[] {
  const rows: RankingRow[] = users.map((user) => {
    if (g === 'global') return { user, value: globalRating(user.ratings ?? {}) }
    const rating = user.ratings?.[g]
    return { user, value: rating ? rating.elo : null, rating }
  })
  return rows.sort((a, b) => {
    if (a.value === null && b.value === null) return a.user.name.localeCompare(b.user.name)
    if (a.value === null) return 1
    if (b.value === null) return -1
    return b.value - a.value || a.user.name.localeCompare(b.user.name)
  })
}
