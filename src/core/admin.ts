import {
  FieldPath,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { ref, set } from 'firebase/database'
import type { Allowlist } from './auth'
import { applyResult } from './elo'
import { listenError } from './listen-error'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import type { MatchWithId } from './matches'
import type { MatchDoc, UserDoc } from './types'

export type { MatchWithId }
import { ratingOf } from './users'

const clean = (list: string[]): string[] => {
  const out: string[] = []
  for (const raw of list) {
    const e = raw.trim().toLowerCase()
    if (e && !out.includes(e)) out.push(e)
  }
  return out
}

/**
 * Clave de un correo en el espejo de RTDB (las claves no admiten '.'): en
 * minúsculas y con todos los '.' cambiados por ','. Las reglas de
 * database.rules.json calculan lo mismo con email.toLowerCase().replace('.', ',').
 */
export function mirrorKey(email: string): string {
  return email.trim().toLowerCase().replaceAll('.', ',')
}

const mirrorOf = (list: string[]): Record<string, true> | null =>
  list.length ? Object.fromEntries(list.map((e) => [mirrorKey(e), true as const])) : null

/**
 * Guarda config/allowlist: correos en minúsculas, sin duplicados; todo admin
 * está también en emails. Lanza Error('self-removal') si el admin que guarda
 * se quitaría a sí mismo (perdería el acceso a esta pantalla).
 *
 * Después escribe el espejo de RTDB (allowlist/{clave}: true y
 * admins/{clave}: true, nodos enteros), que es lo que permite leer y escribir
 * la presencia. Si falla, lanza Error('mirror-failed') (Firestore ya está
 * guardado; basta con volver a guardar).
 */
export async function saveAllowlist(
  emails: string[],
  admins: string[],
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<{ emails: string[]; admins: string[] }> {
  const a = clean(admins)
  const e = clean([...emails, ...a])
  const me = fb.auth.currentUser?.email?.trim().toLowerCase()
  if (me && !a.includes(me)) throw new Error('self-removal')
  await setDoc(doc(fb.db, 'config', 'allowlist'), { emails: e, admins: a })
  try {
    await set(ref(fb.rtdb, 'allowlist'), mirrorOf(e))
    await set(ref(fb.rtdb, 'admins'), mirrorOf(a))
  } catch (err) {
    console.error('admin: no se pudo actualizar el espejo de la lista en Realtime Database', err)
    throw new Error('mirror-failed')
  }
  return { emails: e, admins: a }
}

/** Lee config/allowlist (vacía si no existe). */
export async function getAllowlist(fb: FirebaseHandles = getDefaultFirebase()): Promise<Allowlist> {
  const d = (await getDoc(doc(fb.db, 'config', 'allowlist'))).data() as Partial<Allowlist> | undefined
  return { emails: d?.emails ?? [], admins: d?.admins ?? [] }
}

/** Partidas en disputa, la más antigua primero. */
export function watchDisputed(
  cb: (list: Array<MatchDoc & { id: string }>) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'matches'), where('status', '==', 'disputed'))
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))
    list.sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0))
    cb(list)
  }, listenError('disputas'))
}

/** Deja el avatar del usuario a null: la próxima vez que entre lo vuelve a crear. */
export async function resetAvatar(uid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await updateDoc(doc(fb.db, 'users', uid), { avatar: null })
}

/**
 * Resuelve una partida en disputa: en UNA transacción calcula el ELO exacto
 * con los ratings actuales y escribe la partida (applied + eloDelta) y los dos
 * users (ratings.<juego> + lastMatchId), y guarda la decisión en `resolution`.
 * Lanza 'match-not-disputed' si ya no lo está y 'user-missing' si falta un perfil.
 */
export async function resolveDisputed(
  matchId: string,
  winner: string | 'draw',
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<void> {
  const mref = doc(fb.db, 'matches', matchId)
  await runTransaction(fb.db, async (tx) => {
    const m = (await tx.get(mref)).data() as MatchDoc | undefined
    if (!m) throw new Error('match-not-found')
    if (m.status !== 'disputed') throw new Error('match-not-disputed')
    const [p0, p1] = m.players
    if (winner !== 'draw' && winner !== p0 && winner !== p1) throw new Error('invalid-winner')
    const r0ref = doc(fb.db, 'users', p0)
    const r1ref = doc(fb.db, 'users', p1)
    const u0 = (await tx.get(r0ref)).data() as UserDoc | undefined
    const u1 = (await tx.get(r1ref)).data() as UserDoc | undefined
    if (!u0 || !u1) throw new Error('user-missing')
    const before0 = ratingOf(u0, m.game)
    const before1 = ratingOf(u1, m.game)
    const s0 = winner === 'draw' ? 0.5 : winner === p0 ? 1 : 0
    const [after0, after1] = applyResult(before0, before1, s0)
    tx.update(mref, {
      status: 'applied',
      eloDelta: { [p0]: after0.elo - before0.elo, [p1]: after1.elo - before1.elo },
      resolution: winner,
    })
    tx.update(r0ref, new FieldPath('ratings', m.game), after0, 'lastMatchId', matchId)
    tx.update(r1ref, new FieldPath('ratings', m.game), after1, 'lastMatchId', matchId)
  })
}

/** Una partida activa más antigua que esto se considera atascada. */
export const STUCK_ACTIVE_MS = 60 * 60_000
/** Una terminada sin aplicar se considera atascada pasado este margen (lo normal es aplicarla al momento). */
export const STUCK_FINISHED_MS = 60_000

/** De las candidatas, las atascadas a `now`: activas de hace más de 1 h y terminadas sin aplicar. La más antigua primero. */
export function stuckMatches(list: MatchWithId[], now: number = Date.now()): MatchWithId[] {
  return list
    .filter((m) => {
      if (m.status === 'active') return (m.createdAt?.toMillis() ?? 0) < now - STUCK_ACTIVE_MS
      if (m.status === 'finished') return (m.finishedAt?.toMillis() ?? 0) < now - STUCK_FINISHED_MS
      return false
    })
    .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0))
}

/**
 * Partidas activas o terminadas sin aplicar (candidatas a atascadas; filtrar
 * con stuckMatches). Un solo campo con `in`: no necesita índice compuesto.
 */
export function watchStuckCandidates(cb: (list: MatchWithId[]) => void, fb: FirebaseHandles = getDefaultFirebase()): () => void {
  const q = query(collection(fb.db, 'matches'), where('status', 'in', ['active', 'finished']))
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))),
    listenError('partidas atascadas'),
  )
}

/** Anula una partida activa, en disputa o terminada sin aplicar: no cuenta para el ELO. */
export async function annulMatch(matchId: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await updateDoc(doc(fb.db, 'matches', matchId), { status: 'annulled', finishedAt: serverTimestamp() })
}
