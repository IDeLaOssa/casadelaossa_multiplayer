import {
  FieldPath,
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Firestore,
} from 'firebase/firestore'
import type { Color, Entry } from '../games/chess/logic'
import { applyResult } from './elo'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { listenError } from './listen-error'
import { setPlaying } from './presence'
import type { MatchDoc, Report, UserDoc } from './types'
import { ratingOf } from './users'

export type ReportOutcome = 'waiting' | 'applied' | 'disputed'

// ---------- Lógica pura ----------

/** Dos reportes coinciden si dan el mismo ganador (la razón puede diferir: timeout/resign/normal). */
export function reportsAgree(a: Report, b: Report): boolean {
  return a.winner === b.winner
}

export function scoreFor(uid: string, r: Report): 0 | 0.5 | 1 {
  if (r.winner === 'draw') return 0.5
  return r.winner === uid ? 1 : 0
}

// ---------- Firebase ----------

function currentUid(fb: FirebaseHandles): string {
  const uid = fb.auth.currentUser?.uid
  if (!uid) throw new Error('not-signed-in')
  return uid
}

/** Firestore no admite campos undefined: deja solo winner, reason y score si viene. */
function cleanReport(r: Report): Report {
  return r.score === undefined ? { winner: r.winner, reason: r.reason } : { winner: r.winner, reason: r.reason, score: r.score }
}

function outcomeOf(status: MatchDoc['status']): ReportOutcome | null {
  if (status === 'applied') return 'applied'
  if (status === 'disputed') return 'disputed'
  return null
}

/**
 * tx1: escribe reports.{uid}; si con él ya están los dos, pasa la partida a
 * finished (coinciden) o disputed, con finishedAt del servidor. Devuelve el
 * estado en que queda la partida. Idempotente: si ya había reportado no escribe.
 */
async function writeReport(db: Firestore, matchId: string, uid: string, report: Report): Promise<MatchDoc['status']> {
  const ref = doc(db, 'matches', matchId)
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const m = snap.data() as MatchDoc | undefined
    if (!m) throw new Error('match-not-found')
    if (m.status !== 'active' || uid in m.reports) return m.status
    const reports = { ...m.reports, [uid]: cleanReport(report) }
    const [p0, p1] = m.players
    if (reports[p0] && reports[p1]) {
      const status = reportsAgree(reports[p0], reports[p1]) ? 'finished' : 'disputed'
      tx.update(ref, new FieldPath('reports', uid), reports[uid], 'status', status, 'finishedAt', serverTimestamp())
      return status
    }
    tx.update(ref, new FieldPath('reports', uid), reports[uid])
    return 'active'
  })
}

/**
 * Si los dos reportan a la vez, el commit que pierde la carrera llega con
 * datos viejos y las reglas lo rechazan (permission-denied) antes de que el
 * SDK pueda reintentar la transacción. Se reintenta con datos frescos.
 */
async function writeReportRetrying(
  db: Firestore,
  matchId: string,
  uid: string,
  report: Report,
): Promise<MatchDoc['status']> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await writeReport(db, matchId, uid, report)
    } catch (err) {
      if (attempt >= 3 || (err as { code?: string }).code !== 'permission-denied') throw err
    }
  }
}

/**
 * tx2: si la partida está finished, en una sola transacción calcula el ELO
 * con los ratings ACTUALES de ambos users y escribe la partida (applied +
 * eloDelta) y los dos users (ratings.<juego> + lastMatchId). Si ya está
 * applied (la aplicó el rival), no hace nada. Devuelve el estado final.
 */
export async function applyMatchElo(
  matchId: string,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<MatchDoc['status']> {
  const mref = doc(fb.db, 'matches', matchId)
  try {
    return await runTransaction(fb.db, async (tx) => {
      const m = (await tx.get(mref)).data() as MatchDoc | undefined
      if (!m) throw new Error('match-not-found')
      if (m.status !== 'finished') return m.status
      const [p0, p1] = m.players
      const r0ref = doc(fb.db, 'users', p0)
      const r1ref = doc(fb.db, 'users', p1)
      const u0 = (await tx.get(r0ref)).data() as UserDoc
      const u1 = (await tx.get(r1ref)).data() as UserDoc
      const before0 = ratingOf(u0, m.game)
      const before1 = ratingOf(u1, m.game)
      const [after0, after1] = applyResult(before0, before1, scoreFor(p0, m.reports[p0]))
      tx.update(mref, {
        status: 'applied',
        eloDelta: { [p0]: after0.elo - before0.elo, [p1]: after1.elo - before1.elo },
      })
      tx.update(r0ref, new FieldPath('ratings', m.game), after0, 'lastMatchId', matchId)
      tx.update(r1ref, new FieldPath('ratings', m.game), after1, 'lastMatchId', matchId)
      return 'applied' as const
    })
  } catch (err) {
    // Si el rival la aplicó justo entre nuestra lectura y nuestro commit, las
    // reglas rechazan el segundo apply: eso es éxito, no error.
    const now = (await getDoc(mref)).data() as MatchDoc | undefined
    if (now?.status === 'applied') return 'applied'
    throw err
  }
}

/**
 * Reporta el resultado propio. Con los dos reportes coincidentes aplica el
 * ELO (exactamente una vez aunque ambos lleguen a la vez); si no coinciden
 * queda disputed para el admin. 'waiting' = falta el del rival.
 */
export async function reportResult(
  matchId: string,
  report: Report,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<ReportOutcome> {
  const uid = currentUid(fb)
  let status = await writeReportRetrying(fb.db, matchId, uid, report)
  if (status === 'annulled') throw new Error('match-annulled')
  if (status === 'finished') status = await applyMatchElo(matchId, fb)
  return outcomeOf(status) ?? 'waiting'
}

export function watchMatch(
  id: string,
  cb: (m: MatchDoc) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  return onSnapshot(
    doc(fb.db, 'matches', id),
    (snap) => {
      if (snap.exists()) cb(snap.data() as MatchDoc)
    },
    listenError('partida'),
  )
}

/** Partidas de `uid` en ese estado. Solo array-contains (sin índice compuesto): el estado se filtra en el cliente. */
async function matchesOf(uid: string, status: MatchDoc['status'], fb: FirebaseHandles) {
  const q = query(collection(fb.db, 'matches'), where('players', 'array-contains', uid))
  return (await getDocs(q)).docs
    .map((d) => ({ id: d.id, ...(d.data() as MatchDoc) }))
    .filter((m) => m.status === status)
}

/**
 * Partida activa en la que `uid` aún juega (no ha reportado), o null. Si la
 * hay, vuelve a marcar la presencia como 'playing' (al recargar se reinicia a
 * 'online'). Llamar después de concedePendingAbandons.
 */
export async function resumeActiveMatch(uid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<string | null> {
  const active = (await matchesOf(uid, 'active', fb)).filter((m) => !(uid in m.reports))
  if (active.length === 0) return null
  active.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
  await setPlaying(uid, true, fb)
  return active[0].id
}

/** Lee una vez el documento de una partida (null si no existe). */
export async function loadMatch(id: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<MatchDoc | null> {
  const snap = await getDoc(doc(fb.db, 'matches', id))
  return snap.exists() ? (snap.data() as MatchDoc) : null
}

/**
 * Mensajes de una partida de ajedrez (`matches/{id}/messages`, por `seq`). Cada
 * uno lleva `by`: el anfitrión (players[0]) juega con blancas, como en la partida.
 */
export async function loadChessEntries(matchId: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<Entry[]> {
  const m = await loadMatch(matchId, fb)
  if (!m) throw new Error('match-not-found')
  const snap = await getDocs(query(collection(fb.db, 'matches', matchId, 'messages'), orderBy('seq')))
  return snap.docs.map((d) => {
    const { data, from } = d.data() as { data: unknown; from: string }
    const by: Color = from === m.players[0] ? 'white' : 'black'
    return { ...(data as object), by } as Entry
  })
}

export type MatchWithId = MatchDoc & { id: string }

/**
 * Últimas `max` partidas de `uid` (cualquier estado), la más reciente primero.
 * Solo array-contains (sin índice compuesto): se ordena en el cliente.
 */
export async function listMatchesOf(
  uid: string,
  max = 20,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<MatchWithId[]> {
  const q = query(collection(fb.db, 'matches'), where('players', 'array-contains', uid))
  const all = (await getDocs(q)).docs.map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))
  all.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
  return all.slice(0, max)
}

/**
 * Partidas activas de `uid` en las que aún no ha reportado, en vivo. Solo
 * array-contains (sin índice compuesto): el estado se filtra en el cliente.
 */
export function watchActiveMatches(
  uid: string,
  cb: (list: MatchWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'matches'), where('players', 'array-contains', uid))
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))
      .filter((m) => m.status === 'active' && !(uid in (m.reports ?? {})))
    list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))
    cb(list)
  }, listenError('partidas activas'))
}

/**
 * Partidas en marcha de todo el grupo, en vivo. Una sola condición de igualdad
 * (sin índice compuesto).
 */
export function watchGroupActiveMatches(
  cb: (list: MatchWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'matches'), where('status', '==', 'active'))
  const log = listenError('partidas en marcha')
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))),
    // Sin datos es mejor no emparejar a nadie que dejar parejas viejas.
    (err) => {
      log(err)
      cb([])
    },
  )
}

/**
 * Partidas con ELO aplicado terminadas desde `sinceMs`, en vivo, la más nueva
 * primero. Una sola condición de rango (sin índice compuesto): el estado se
 * filtra y se ordena en el cliente.
 */
export function watchRecentMatches(
  sinceMs: number,
  cb: (list: MatchWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'matches'), where('finishedAt', '>=', Timestamp.fromMillis(sinceMs)))
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ ...(d.data() as MatchDoc), id: d.id }))
      .filter((m) => m.status === 'applied')
    list.sort((a, b) => (b.finishedAt?.toMillis() ?? 0) - (a.finishedAt?.toMillis() ?? 0))
    cb(list)
  }, listenError('partidas recientes'))
}

/** Reclama la victoria por abandono del rival (> 30 s offline). La partida sigue activa hasta que él lo admita. */
export async function claimAbandon(matchId: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  const uid = currentUid(fb)
  await reportResult(matchId, { winner: uid, reason: 'abandon' }, fb)
}

/** Aplica el ELO de las partidas de `uid` que quedaron en finished (un cliente cayó entre tx1 y tx2). */
export async function settlePendingMatches(uid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  for (const m of await matchesOf(uid, 'finished', fb)) await applyMatchElo(m.id, fb)
}

/**
 * Al entrar: admite (derrota) las partidas activas propias en las que el
 * único reporte es el abandono reclamado por el rival, y después liquida las
 * partidas atascadas en finished (settlePendingMatches).
 */
export async function concedePendingAbandons(uid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  for (const m of await matchesOf(uid, 'active', fb)) {
    const rival = m.players[0] === uid ? m.players[1] : m.players[0]
    const keys = Object.keys(m.reports)
    const claim = m.reports[rival]
    if (keys.length === 1 && claim && claim.reason === 'abandon' && claim.winner === rival) {
      await reportResult(m.id, { winner: rival, reason: 'abandon' }, fb)
    }
  }
  await settlePendingMatches(uid, fb)
}
