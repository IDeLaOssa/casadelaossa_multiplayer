// Lecturas y escrituras del torneo de carreras en Firestore.
//
// tournaments/{tid}: el torneo; entries/{uid}: inscritos; slots/{sid}: un
// documento por cruce (sid = r<ronda>-<índice>). La lógica pura del cuadro
// vive en tournament-bracket.ts; firestore.rules valida cada transición.

import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Transaction,
} from 'firebase/firestore'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { listenError } from './listen-error'
import { bracketSize, deadlineWinner, drawBracket, nextOf, roundsOf, type Entrant } from './tournament-bracket'
import type { EntryDoc, MatchDoc, SlotDoc, SlotHow, TournamentDoc, UserDoc } from './types'
import { ratingOf } from './users'

export type TournamentWithId = TournamentDoc & { id: string }
export type SlotWithId = SlotDoc & { id: string }

const DAY_MS = 86_400_000
const OPEN_STATUSES: TournamentDoc['status'][] = ['signup', 'running']

function currentUid(fb: FirebaseHandles): string {
  const uid = fb.auth.currentUser?.uid
  if (!uid) throw new Error('not-signed-in')
  return uid
}

const tournamentRef = (fb: FirebaseHandles, tid: string) => doc(fb.db, 'tournaments', tid)
const slotRef = (fb: FirebaseHandles, tid: string, sid: string) => doc(fb.db, 'tournaments', tid, 'slots', sid)
const entryRef = (fb: FirebaseHandles, tid: string, uid: string) => doc(fb.db, 'tournaments', tid, 'entries', uid)

/** Fecha límite de un cruce que empieza ahora (las reglas admiten ±1 h de desfase de reloj). */
const deadlineFrom = (roundDays: number) => Timestamp.fromMillis(Date.now() + roundDays * DAY_MS)

const isDenied = (err: unknown) => (err as { code?: string }).code === 'permission-denied'

// ---------- Crear, inscribirse, sortear, cancelar ----------

/** Crea un torneo en inscripción (solo admin). Lanza Error('tournament-open') si ya hay uno abierto. */
export async function createTournament(
  name: string,
  signupDays: number,
  roundDays: number,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<string> {
  const uid = currentUid(fb)
  const clean = name.trim()
  if (!clean || clean.length > 60 || !(signupDays > 0 && signupDays <= 30)
    || !Number.isInteger(roundDays) || roundDays < 1 || roundDays > 14) {
    throw new Error('invalid-tournament')
  }
  const open = await getDocs(query(collection(fb.db, 'tournaments'), where('status', 'in', OPEN_STATUSES)))
  if (!open.empty) throw new Error('tournament-open')
  const ref = doc(collection(fb.db, 'tournaments'))
  await setDoc(ref, {
    name: clean,
    game: 'racing',
    status: 'signup',
    createdBy: uid,
    createdAt: serverTimestamp(),
    signupUntil: Timestamp.fromMillis(Date.now() + signupDays * DAY_MS),
    roundDays,
    size: null,
    champion: null,
    finishedAt: null,
  })
  return ref.id
}

/** Se apunta el usuario actual (solo en inscripción). Si ya estaba, no hace nada. */
export async function joinTournament(tid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  const uid = currentUid(fb)
  const ref = entryRef(fb, tid, uid)
  if ((await getDoc(ref)).exists()) return
  await setDoc(ref, { uid, at: serverTimestamp() })
}

/** Se borra el usuario actual (solo en inscripción). */
export async function leaveTournament(tid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await deleteDoc(entryRef(fb, tid, currentUid(fb)))
}

/**
 * Cierra la inscripción y sortea (solo admin): lee los inscritos y su ELO de
 * carreras, calcula el cuadro y, en un solo lote, crea todos los cruces y
 * pasa el torneo a running con `size`. Los cruces que ya tienen a sus dos
 * jugadores (primera ronda, o segunda completada por exenciones) empiezan ya.
 */
export async function closeAndDraw(tid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  const t = (await getDoc(tournamentRef(fb, tid))).data() as TournamentDoc | undefined
  if (!t) throw new Error('tournament-not-found')
  if (t.status !== 'signup') throw new Error('tournament-not-signup')
  const entries = (await getDocs(collection(fb.db, 'tournaments', tid, 'entries'))).docs.map((d) => d.data() as EntryDoc)
  if (entries.length < 2) throw new Error('not-enough-entrants')

  const users = await Promise.all(entries.map((e) => getDoc(doc(fb.db, 'users', e.uid))))
  const entrants: Entrant[] = entries.map((e, i) => {
    const u = users[i]!.data() as UserDoc | undefined
    return { uid: e.uid, elo: u ? ratingOf(u, 'racing').elo : 1200, at: e.at?.toMillis() ?? 0 }
  })
  const seeds = drawBracket(tid, entrants)

  const batch = writeBatch(fb.db)
  for (const s of seeds) {
    const starts = s.a !== null && s.b !== null && s.winner === null
    const data: Record<string, unknown> = {
      round: s.round, index: s.index, a: s.a, b: s.b, seedA: s.seedA, seedB: s.seedB, eloA: s.eloA, eloB: s.eloB,
      circuit: s.circuit,
      startedAt: starts ? serverTimestamp() : null,
      deadline: starts ? deadlineFrom(t.roundDays) : null,
      winner: s.winner, how: s.how, matchId: null,
    }
    batch.set(slotRef(fb, tid, s.sid), data)
  }
  batch.update(tournamentRef(fb, tid), { status: 'running', size: bracketSize(entrants.length) })
  await batch.commit()
}

/** Cancela el torneo (solo admin). */
export async function cancelTournament(tid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await updateDoc(tournamentRef(fb, tid), { status: 'cancelled', finishedAt: serverTimestamp() })
}

// ---------- Avance ----------

/**
 * Dentro de la transacción: lee lo que haga falta y escribe en el mismo lote
 * la decisión del cruce y el avance (lado que toca del siguiente, que empieza
 * si queda completo; o, en la final, el campeón). Todas las lecturas van
 * antes de la primera escritura, como exigen las transacciones.
 */
async function writeDecision(
  tx: Transaction, fb: FirebaseHandles, tid: string, t: TournamentDoc, sid: string, winner: string, how: SlotHow,
  s: SlotDoc,
): Promise<void> {
  const next = nextOf(sid, roundsOf(t.size!))
  const nref = next ? slotRef(fb, tid, next.sid) : null
  const n = nref ? ((await tx.get(nref)).data() as SlotDoc | undefined) : undefined
  if (nref && !n) throw new Error('slot-not-found')

  tx.update(slotRef(fb, tid, sid), { winner, how })
  if (!next || !nref || !n) {
    tx.update(tournamentRef(fb, tid), { status: 'finished', champion: winner, finishedAt: serverTimestamp() })
    return
  }
  const fromA = winner === s.a
  const seed = fromA ? s.seedA : s.seedB
  const elo = fromA ? s.eloA : s.eloB
  const other = next.side === 'a' ? n.b : n.a
  const patch: Record<string, unknown> = next.side === 'a'
    ? { a: winner, seedA: seed, eloA: elo }
    : { b: winner, seedB: seed, eloB: elo }
  if (other !== null && n.winner === null) {
    patch.startedAt = serverTimestamp()
    patch.deadline = deadlineFrom(t.roundDays)
  }
  tx.update(nref, patch)
}

type Decide = (s: SlotDoc, t: TournamentDoc, tx: Transaction) => Promise<{ winner: string; how: SlotHow } | null>

/**
 * Decide `sid` con `pick` (null = aún no hay nada que decidir) en una
 * transacción. Idempotente: si el cruce ya tiene ganador no hace nada. Si
 * otro cliente lo decidió a la vez, el commit perdedor llega con datos viejos
 * y las reglas lo rechazan antes de que el SDK reintente: si al releer ya hay
 * ganador, es éxito. Si el rechazo vino de un cruce hermano que colocó a su
 * ganador en el mismo cruce siguiente, se reintenta con datos frescos.
 */
async function decide(tid: string, sid: string, fb: FirebaseHandles, pick: Decide): Promise<void> {
  const sref = slotRef(fb, tid, sid)
  for (let attempt = 1; ; attempt++) {
    try {
      await decideOnce(tid, sid, fb, pick)
      return
    } catch (err) {
      if (!isDenied(err)) throw err
      // Ya lo decidió otro: éxito (idempotente).
      if (((await getDoc(sref)).data() as SlotDoc | undefined)?.winner) return
      // Un cruce hermano escribió a la vez en el mismo cruce siguiente: se
      // reintenta con datos frescos (hasta 3 intentos en total).
      if (attempt >= 3) throw err
    }
  }
}

async function decideOnce(tid: string, sid: string, fb: FirebaseHandles, pick: Decide): Promise<void> {
  const sref = slotRef(fb, tid, sid)
  await runTransaction(fb.db, async (tx) => {
    const s = (await tx.get(sref)).data() as SlotDoc | undefined
    if (!s) throw new Error('slot-not-found')
    if (s.winner !== null) return
    const t = (await tx.get(tournamentRef(fb, tid))).data() as TournamentDoc | undefined
    if (!t) throw new Error('tournament-not-found')
    if (t.status !== 'running') throw new Error('tournament-not-running')
    const choice = await pick(s, t, tx)
    if (!choice) return
    await writeDecision(tx, fb, tid, t, sid, choice.winner, choice.how, s)
  })
}

/** Ganador de una partida terminada: el de los reportes o la resolución del admin ('draw' si empate). */
function matchWinner(m: MatchDoc): string | null {
  if (m.status !== 'finished' && m.status !== 'applied') return null
  return m.resolution ?? m.reports[m.players[0]]?.winner ?? null
}

/**
 * Si la partida anotada en el cruce terminó con ganador, lo hace avanzar
 * (`how: 'race'`); en la final, el torneo termina con su campeón. Con empate,
 * partida en curso o en disputa no hace nada. Idempotente y seguro a la vez
 * desde los dos jugadores.
 */
export async function advanceByRace(tid: string, sid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await decide(tid, sid, fb, async (s, _t, tx) => {
    if (!s.matchId) return null
    const m = (await tx.get(doc(fb.db, 'matches', s.matchId))).data() as MatchDoc | undefined
    const w = m ? matchWinner(m) : null
    if (!w || (w !== s.a && w !== s.b)) return null
    return { winner: w, how: 'race' }
  })
}

/**
 * «Pasar por plazo»: avanza el de más ELO al sortear (desempate: mejor cabeza).
 * Las reglas exigen el plazo vencido y que no haya carrera anotada que
 * decidiera (o que terminara en empate); si no, lanza permission-denied.
 */
export async function advanceByDeadline(tid: string, sid: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await decide(tid, sid, fb, async (s) => {
    if (s.a === null || s.b === null || s.eloA === null || s.eloB === null || s.seedA === null || s.seedB === null) {
      throw new Error('slot-incomplete')
    }
    const winner = deadlineWinner({ a: s.a, b: s.b, eloA: s.eloA, eloB: s.eloB, seedA: s.seedA, seedB: s.seedB })
    return { winner, how: 'deadline' }
  })
}

/** El admin fija a mano el ganador de un cruce pendiente. Lanza Error('slot-decided') o Error('not-in-slot'). */
export async function adminSetWinner(
  tid: string,
  sid: string,
  uid: string,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<void> {
  const s = (await getDoc(slotRef(fb, tid, sid))).data() as SlotDoc | undefined
  if (!s) throw new Error('slot-not-found')
  if (s.winner !== null) throw new Error('slot-decided')
  if (uid !== s.a && uid !== s.b) throw new Error('not-in-slot')
  await decide(tid, sid, fb, async () => ({ winner: uid, how: 'admin' }))
}

// ---------- Lecturas ----------

/** El torneo abierto (signup o running), o null; en vivo. */
export function watchOpenTournament(
  cb: (t: TournamentWithId | null) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'tournaments'), where('status', 'in', OPEN_STATUSES))
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ ...(d.data() as TournamentDoc), id: d.id }))
    list.sort((x, y) => (y.createdAt?.toMillis() ?? Infinity) - (x.createdAt?.toMillis() ?? Infinity))
    cb(list[0] ?? null)
  }, listenError('torneo abierto'))
}

/** Un torneo por id (en cualquier estado), en vivo; null si no existe. */
export function watchTournament(
  tid: string,
  cb: (t: TournamentWithId | null) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  return onSnapshot(tournamentRef(fb, tid), (snap) => {
    cb(snap.exists() ? { ...(snap.data() as TournamentDoc), id: snap.id } : null)
  }, listenError('torneo'))
}

/** Cruces del torneo por ronda e índice, en vivo. */
export function watchSlots(
  tid: string,
  cb: (slots: SlotWithId[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  return onSnapshot(collection(fb.db, 'tournaments', tid, 'slots'), (snap) => {
    const list = snap.docs.map((d) => ({ ...(d.data() as SlotDoc), id: d.id }))
    list.sort((x, y) => x.round - y.round || x.index - y.index)
    cb(list)
  }, listenError('cruces del torneo'))
}

/** Inscritos por orden de inscripción, en vivo. */
export function watchEntries(
  tid: string,
  cb: (entries: EntryDoc[]) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  return onSnapshot(collection(fb.db, 'tournaments', tid, 'entries'), (snap) => {
    const list = snap.docs.map((d) => d.data() as EntryDoc)
    list.sort((x, y) => (x.at?.toMillis() ?? Infinity) - (y.at?.toMillis() ?? Infinity))
    cb(list)
  }, listenError('inscritos del torneo'))
}

/** Torneos terminados, el más reciente primero (el primero da el 🏆 vigente). */
export async function listFinishedTournaments(fb: FirebaseHandles = getDefaultFirebase()): Promise<TournamentWithId[]> {
  const snap = await getDocs(query(collection(fb.db, 'tournaments'), where('status', '==', 'finished')))
  const list = snap.docs.map((d) => ({ ...(d.data() as TournamentDoc), id: d.id }))
  list.sort((x, y) => (y.finishedAt?.toMillis() ?? 0) - (x.finishedAt?.toMillis() ?? 0))
  return list
}

/**
 * Campeón del último torneo terminado, en vivo. Sin orderBy para no necesitar
 * índice compuesto: hay muy pocos torneos y el más reciente se elige aquí.
 */
export function watchLatestChampion(
  cb: (uid: string | null) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  const q = query(collection(fb.db, 'tournaments'), where('status', '==', 'finished'))
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => d.data() as TournamentDoc)
    // finishedAt null = hora del servidor aún pendiente: es el recién terminado.
    list.sort((x, y) => (y.finishedAt?.toMillis() ?? Infinity) - (x.finishedAt?.toMillis() ?? Infinity))
    cb(list[0]?.champion ?? null)
  }, listenError('campeón'))
}

/** Opciones del reto de un cruce (las reglas exigen exactamente estas). */
export function tournamentChallengeOptions(tid: string, slot: SlotWithId): Record<string, string> {
  return { circuit: slot.circuit, tournament: tid, slot: slot.id }
}
