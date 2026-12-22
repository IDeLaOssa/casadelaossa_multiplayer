import {
  Timestamp,
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import type { GameId } from './contracts'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { listenError } from './listen-error'
import type { ChallengeDoc, MatchDoc, SlotDoc } from './types'

export const CHALLENGE_TTL_MS = 30_000
/** Desfase de reloj cliente/servidor que se tolera al interpretar un rechazo de aceptación como caducidad. */
const CLOCK_SKEW_MS = 5_000
/** Cuánto tiempo sigue entregando watchOutgoing un reto ya aceptado (para que el retador salte a la partida). */
const OUTGOING_ACCEPTED_WINDOW_MS = 2 * 60_000

export type ChallengeWithId = ChallengeDoc & { id: string }

function currentUid(fb: FirebaseHandles): string {
  const uid = fb.auth.currentUser?.uid
  if (!uid) throw new Error('not-signed-in')
  return uid
}

/** Crea un reto pendiente que caduca a los 30 s. Devuelve su id. */
export async function sendChallenge(
  to: string,
  game: GameId,
  options: Record<string, string>,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<string> {
  const from = currentUid(fb)
  const ref = await addDoc(collection(fb.db, 'challenges'), {
    from,
    to,
    game,
    options,
    status: 'pending',
    matchId: null,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + CHALLENGE_TTL_MS),
  })
  return ref.id
}

/** Retos pendientes dirigidos a `uid` (incluidos los ya caducados que nadie marcó: la UI mira expiresAt). */
export function watchIncoming(
  uid: string,
  cb: (c: ChallengeWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'challenges'), where('to', '==', uid), where('status', '==', 'pending'))
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as ChallengeDoc), id: d.id }))),
    listenError('retos recibidos'),
  )
}

/**
 * Retos enviados por `uid` pendientes o aceptados hace poco (el aceptado trae
 * matchId para entrar en la partida). Un único filtro de igualdad (from): no
 * necesita índice compuesto; el estado y los aceptados antiguos se filtran en
 * el cliente.
 */
export function watchOutgoing(
  uid: string,
  cb: (c: ChallengeWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'challenges'), where('from', '==', uid))
  return onSnapshot(q, (snap) => {
    const cutoff = Date.now() - OUTGOING_ACCEPTED_WINDOW_MS
    cb(
      snap.docs
        .map((d) => ({ ...(d.data() as ChallengeDoc), id: d.id }))
        .filter((c) => c.status === 'pending' || (c.status === 'accepted' && (c.expiresAt?.toMillis() ?? 0) >= cutoff)),
    )
  }, listenError('retos enviados'))
}

/**
 * ¿Tiene `uid` una partida activa en la que aún no ha reportado? Solo
 * array-contains (sin índice compuesto): el estado se filtra en el cliente.
 */
async function isBusy(uid: string, fb: FirebaseHandles): Promise<boolean> {
  const q = query(collection(fb.db, 'matches'), where('players', 'array-contains', uid))
  const snap = await getDocs(q)
  return snap.docs.some((d) => {
    const m = d.data() as MatchDoc
    return m.status === 'active' && !(uid in (m.reports ?? {}))
  })
}

export type AcceptOptions = {
  /**
   * ¿Sigue conectado el retador? Si devuelve false no se acepta (lanza
   * 'challenger-offline'): si cerró la pestaña perdería por abandono sin jugar.
   */
  challengerOnline?: (uid: string) => boolean | Promise<boolean>
}

/**
 * Acepta el reto (solo el retado). Lanza Error('challenge-expired') si ha
 * caducado (y lo marca expired), Error('opponent-busy') si alguno de los dos
 * está en una partida activa, Error('challenger-offline') si la comprobación
 * de presencia dice que el retador se ha ido o Error('tournament-slot-closed')
 * si es el reto de un cruce del torneo ya decidido (y lo rechaza). Devuelve el
 * id de la partida nueva.
 */
export async function acceptChallenge(
  id: string,
  fb: FirebaseHandles = getDefaultFirebase(),
  opts: AcceptOptions = {},
): Promise<string> {
  const cref = doc(fb.db, 'challenges', id)
  const expired = (c: ChallengeDoc) => Date.now() > c.expiresAt.toMillis()

  // Comprobación previa (sin transacción: las consultas no pueden ir dentro).
  const first = (await getDoc(cref)).data() as ChallengeDoc | undefined
  if (!first) throw new Error('challenge-not-found')
  if (first.status !== 'pending') throw new Error(`challenge-${first.status}`)
  if (!expired(first)) {
    if (opts.challengerOnline && !(await opts.challengerOnline(first.from))) throw new Error('challenger-offline')
    const [fromBusy, toBusy] = await Promise.all([isBusy(first.from, fb), isBusy(first.to, fb)])
    if (fromBusy || toBusy) throw new Error('opponent-busy')
  }

  const mref = doc(collection(fb.db, 'matches'))
  let outcome: 'expired' | 'accepted' | 'slot-closed'
  try {
    outcome = await runTransaction(fb.db, async (tx) => {
      const snap = await tx.get(cref)
      const c = snap.data() as ChallengeDoc | undefined
      if (!c) throw new Error('challenge-not-found')
      if (c.status !== 'pending') throw new Error(`challenge-${c.status}`)
      if (expired(c)) {
        tx.update(cref, { status: 'expired' })
        return 'expired' as const
      }
      // Reto de un cruce del torneo: la partida se anota en el cruce en esta
      // misma transacción (las reglas no dejan crear una sin la otra). Si el
      // cruce ya está decidido, el reto ya no vale: se rechaza.
      const { tournament, slot } = c.options
      const sref = tournament && slot ? doc(fb.db, 'tournaments', tournament, 'slots', slot) : null
      if (sref) {
        const s = (await tx.get(sref)).data() as SlotDoc | undefined
        if (!s || s.winner !== null) {
          tx.update(cref, { status: 'declined' })
          return 'slot-closed' as const
        }
        tx.update(sref, { matchId: mref.id })
      }
      tx.update(cref, { status: 'accepted', matchId: mref.id })
      tx.set(mref, {
        game: c.game,
        players: [c.from, c.to],
        options: c.options,
        challengeId: id,
        status: 'active',
        reports: {},
        eloDelta: null,
        createdAt: serverTimestamp(),
        finishedAt: null,
      })
      return 'accepted' as const
    })
  } catch (err) {
    // Con el reloj local atrasado respecto al del servidor, el reto puede
    // haber caducado para las reglas (request.time > expiresAt) aunque aquí
    // pareciera vigente: eso es un challenge-expired, no un error de permisos.
    if ((err as { code?: string }).code !== 'permission-denied') throw err
    const now = (await getDoc(cref)).data() as ChallengeDoc | undefined
    if (now?.status === 'pending' && now.expiresAt.toMillis() <= Date.now() + CLOCK_SKEW_MS) {
      throw new Error('challenge-expired')
    }
    throw err
  }
  if (outcome === 'expired') throw new Error('challenge-expired')
  if (outcome === 'slot-closed') throw new Error('tournament-slot-closed')
  return mref.id
}

/** Lee un reto (null si no existe). */
export async function getChallenge(id: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<ChallengeWithId | null> {
  const snap = await getDoc(doc(fb.db, 'challenges', id))
  return snap.exists() ? { ...(snap.data() as ChallengeDoc), id } : null
}

export async function declineChallenge(id: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await updateDoc(doc(fb.db, 'challenges', id), { status: 'declined' })
}

export async function cancelChallenge(id: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await updateDoc(doc(fb.db, 'challenges', id), { status: 'cancelled' })
}
