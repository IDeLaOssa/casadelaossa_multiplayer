import { Timestamp, collection, doc, getDoc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore';
import { get, ref } from 'firebase/database';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acceptChallenge,
  cancelChallenge,
  declineChallenge,
  sendChallenge,
  watchIncoming,
  watchOutgoing,
} from '../../src/core/challenges';
import {
  applyMatchElo,
  claimAbandon,
  concedePendingAbandons,
  reportResult,
  resumeActiveMatch,
  settlePendingMatches,
  watchGroupActiveMatches,
  watchMatch,
  type MatchWithId,
} from '../../src/core/matches';
import type { FirebaseHandles } from '../../src/core/firebase';
import type { ChallengeDoc, MatchDoc } from '../../src/core/types';
import { ensureUserDoc } from '../../src/core/users';
import {
  cleanupEmulators,
  resetEmulators,
  seedAllowlist,
  seedDoc,
  signInTestUser,
  teardownApps,
  until,
} from './helpers/emulator-users';

// createFirebase cachea por nombre: cada usuario de cada test usa un nombre de app nuevo.
let appSeq = 0;
type P = { fb: FirebaseHandles; uid: string };
async function player(email: string, name: string): Promise<P> {
  const fb = await signInTestUser(`cm-${appSeq++}`, email);
  const uid = fb.auth.currentUser!.uid;
  await ensureUserDoc({ uid, displayName: name, photoURL: null }, fb);
  return { fb, uid };
}

let alice: P, bob: P, carol: P;

beforeEach(async () => {
  await resetEmulators();
  await seedAllowlist(['alice@test.com', 'bob@test.com', 'carol@test.com']);
  alice = await player('alice@test.com', 'Alice');
  bob = await player('bob@test.com', 'Bob');
  carol = await player('carol@test.com', 'Carol');
});
afterEach(teardownApps);
afterAll(cleanupEmulators);

const matchOf = async (p: P, id: string) => (await getDoc(doc(p.fb.db, 'matches', id))).data() as MatchDoc;
const userOf = async (p: P, uid: string) => (await getDoc(doc(p.fb.db, 'users', uid))).data()!;
const challengeOf = async (p: P, id: string) => (await getDoc(doc(p.fb.db, 'challenges', id))).data() as ChallengeDoc;
const matchCount = async (p: P) => (await getDocs(collection(p.fb.db, 'matches'))).size;

/** from reta a to y to acepta: devuelve el id de la partida. */
async function startMatch(from: P, to: P): Promise<string> {
  const cid = await sendChallenge(to.uid, 'chess', { time: '5+3' }, from.fb);
  return acceptChallenge(cid, to.fb);
}

describe('partidas en marcha del grupo', () => {
  it('cualquiera de la lista ve en vivo las activas de los demás', async () => {
    let seen: MatchWithId[] = [];
    const stop = watchGroupActiveMatches((l) => (seen = l), carol.fb);
    const mid = await startMatch(alice, bob);
    await until(() => seen, (l) => l.some((m) => m.id === mid));
    expect(seen.map((m) => [m.players, m.status])).toEqual([[[alice.uid, bob.uid], 'active']]);
    stop();
  });
});

describe('retos', () => {
  it('enviar y aceptar crea la partida con el retador como anfitrión', async () => {
    const cid = await sendChallenge(bob.uid, 'chess', { time: '5+3' }, alice.fb);
    const c = await challengeOf(alice, cid);
    expect(c.status).toBe('pending');
    expect(c.expiresAt.toMillis() - c.createdAt.toMillis()).toBeGreaterThan(25_000);

    const mid = await acceptChallenge(cid, bob.fb);
    const m = await matchOf(bob, mid);
    expect(m.players).toEqual([alice.uid, bob.uid]);
    expect(m.status).toBe('active');
    expect(m.challengeId).toBe(cid);
    expect(m.options).toEqual({ time: '5+3' });
    const after = await challengeOf(alice, cid);
    expect(after.status).toBe('accepted');
    expect(after.matchId).toBe(mid);
  });

  it('una segunda aceptación del mismo reto falla y no crea otra partida', async () => {
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await acceptChallenge(cid, bob.fb);
    await expect(acceptChallenge(cid, bob.fb)).rejects.toThrow();
    expect(await matchCount(bob)).toBe(1);
  });

  it('aceptar un reto caducado lanza challenge-expired, lo marca expired y no crea partida', async () => {
    const past = Date.now() - 60_000;
    await seedDoc('challenges/old', {
      from: alice.uid, to: bob.uid, game: 'chess', options: {}, status: 'pending', matchId: null,
      createdAt: Timestamp.fromMillis(past - 30_000), expiresAt: Timestamp.fromMillis(past),
    });
    await expect(acceptChallenge('old', bob.fb)).rejects.toThrow('challenge-expired');
    expect((await challengeOf(bob, 'old')).status).toBe('expired');
    expect(await matchCount(bob)).toBe(0);
  });

  it('reloj local atrasado: el rechazo de las reglas por caducidad se traduce a challenge-expired', async () => {
    const realNow = Date.now();
    await seedDoc('challenges/skew', {
      from: alice.uid, to: bob.uid, game: 'chess', options: {}, status: 'pending', matchId: null,
      createdAt: Timestamp.fromMillis(realNow - 31_000), expiresAt: Timestamp.fromMillis(realNow - 1_000),
    });
    // El cliente va 3 s atrasado: para él el reto aún vive 2 s; para el servidor ya caducó.
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow - 3_000);
    try {
      await expect(acceptChallenge('skew', bob.fb)).rejects.toThrow('challenge-expired');
    } finally {
      spy.mockRestore();
    }
    expect(await matchCount(bob)).toBe(0);
  });

  it('aceptar cuando el retador ya está en una partida activa lanza opponent-busy', async () => {
    await startMatch(alice, carol);
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await expect(acceptChallenge(cid, bob.fb)).rejects.toThrow('opponent-busy');
    expect(await matchCount(bob)).toBe(1);
    expect((await challengeOf(bob, cid)).status).toBe('pending');
  });

  it('aceptar estando el propio retado en partida activa también lanza opponent-busy', async () => {
    await startMatch(carol, bob);
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await expect(acceptChallenge(cid, bob.fb)).rejects.toThrow('opponent-busy');
  });

  it('con la comprobación de presencia, si el retador se ha ido lanza challenger-offline y no crea partida', async () => {
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    const seen: string[] = [];
    await expect(
      acceptChallenge(cid, bob.fb, { challengerOnline: (uid) => (seen.push(uid), false) }),
    ).rejects.toThrow('challenger-offline');
    expect(seen).toEqual([alice.uid]);
    expect(await matchCount(bob)).toBe(0);
    expect((await challengeOf(bob, cid)).status).toBe('pending');
    // Con el retador conectado se acepta con normalidad.
    const mid = await acceptChallenge(cid, bob.fb, { challengerOnline: async () => true });
    expect((await matchOf(bob, mid)).status).toBe('active');
  });

  it('rechazar y cancelar', async () => {
    const c1 = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await declineChallenge(c1, bob.fb);
    expect((await challengeOf(alice, c1)).status).toBe('declined');
    await expect(acceptChallenge(c1, bob.fb)).rejects.toThrow();

    const c2 = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await cancelChallenge(c2, alice.fb);
    expect((await challengeOf(alice, c2)).status).toBe('cancelled');
    expect(await matchCount(alice)).toBe(0);
  });

  it('watchIncoming y watchOutgoing entregan los retos con id', async () => {
    let incoming: string[] = [];
    let outgoing: Array<{ id: string; status: string }> = [];
    const u1 = watchIncoming(bob.uid, (cs) => (incoming = cs.map((c) => c.id)), bob.fb);
    const u2 = watchOutgoing(alice.uid, (cs) => (outgoing = cs.map((c) => ({ id: c.id, status: c.status }))), alice.fb);
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    await until(() => incoming, (v) => v.includes(cid));
    await until(() => outgoing, (v) => v.some((c) => c.id === cid && c.status === 'pending'));
    await acceptChallenge(cid, bob.fb);
    await until(() => incoming, (v) => !v.includes(cid));
    await until(() => outgoing, (v) => v.some((c) => c.id === cid && c.status === 'accepted'));
    u1();
    u2();
  });
});

describe('partidas y ELO', () => {
  it('dos reportes coincidentes a la vez: ELO aplicado una sola vez', async () => {
    const mid = await startMatch(alice, bob);
    const results = await Promise.all([
      reportResult(mid, { winner: alice.uid, reason: 'normal' }, alice.fb),
      reportResult(mid, { winner: alice.uid, reason: 'normal' }, bob.fb),
    ]);
    expect(results).toContain('applied');
    const m = await matchOf(alice, mid);
    expect(m.status).toBe('applied');
    expect(m.eloDelta).toEqual({ [alice.uid]: 20, [bob.uid]: -20 });
    const a = await userOf(alice, alice.uid);
    const b = await userOf(alice, bob.uid);
    expect(a.ratings.chess).toEqual({ elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 });
    expect(b.ratings.chess).toEqual({ elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 });
    expect(a.lastMatchId).toBe(mid);
    expect(b.lastMatchId).toBe(mid);
  });

  it('reportes secuenciales: waiting y luego applied; repetir no reaplica', async () => {
    const mid = await startMatch(alice, bob);
    expect(await reportResult(mid, { winner: 'draw', reason: 'normal' }, alice.fb)).toBe('waiting');
    expect(await reportResult(mid, { winner: 'draw', reason: 'normal' }, bob.fb)).toBe('applied');
    expect(await reportResult(mid, { winner: 'draw', reason: 'normal' }, alice.fb)).toBe('applied');
    const a = await userOf(alice, alice.uid);
    expect(a.ratings.chess).toEqual({ elo: 1200, games: 1, wins: 0, losses: 0, draws: 1 });
  });

  it('reportes contradictorios: disputed y ratings sin cambios', async () => {
    const mid = await startMatch(alice, bob);
    const results = await Promise.all([
      reportResult(mid, { winner: alice.uid, reason: 'normal' }, alice.fb),
      reportResult(mid, { winner: bob.uid, reason: 'normal' }, bob.fb),
    ]);
    expect(results).toContain('disputed');
    const m = await matchOf(alice, mid);
    expect(m.status).toBe('disputed');
    expect(m.eloDelta).toBeNull();
    expect((await userOf(alice, alice.uid)).ratings).toEqual({});
    expect((await userOf(alice, bob.uid)).ratings).toEqual({});
  });

  it('un tercero que reporta en una partida ajena recibe permission-denied (no se oculta en los reintentos)', async () => {
    const mid = await startMatch(alice, bob);
    await expect(reportResult(mid, { winner: carol.uid, reason: 'normal' }, carol.fb)).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect((await matchOf(alice, mid)).reports).toEqual({});
  });

  it('reportar en una partida anulada lanza match-annulled', async () => {
    await seedDoc('matches/annulled', {
      game: 'chess', players: [alice.uid, bob.uid], options: {}, challengeId: 'x', status: 'annulled',
      reports: {}, eloDelta: null, createdAt: Timestamp.now(), finishedAt: Timestamp.now(),
    });
    await expect(reportResult('annulled', { winner: alice.uid, reason: 'normal' }, alice.fb)).rejects.toThrow(
      'match-annulled',
    );
  });

  it('watchMatch entrega los cambios de la partida', async () => {
    const mid = await startMatch(alice, bob);
    let status = '';
    const unsub = watchMatch(mid, (m) => (status = m.status), alice.fb);
    await until(() => status, (s) => s === 'active');
    await reportResult(mid, { winner: bob.uid, reason: 'resign' }, alice.fb);
    await reportResult(mid, { winner: bob.uid, reason: 'normal' }, bob.fb);
    await until(() => status, (s) => s === 'applied');
    unsub();
  });

  it('resumeActiveMatch devuelve la partida activa y marca playing', async () => {
    const mid = await startMatch(alice, bob);
    expect(await resumeActiveMatch(alice.uid, alice.fb)).toBe(mid);
    expect(await resumeActiveMatch(bob.uid, bob.fb)).toBe(mid);
    expect(await resumeActiveMatch(carol.uid, carol.fb)).toBeNull();
    const st = await get(ref(alice.fb.rtdb, `status/${alice.uid}/state`));
    expect(st.val()).toBe('playing');
    const carolSt = await get(ref(carol.fb.rtdb, `status/${carol.uid}/state`));
    expect(carolSt.val()).not.toBe('playing');
  });

  it('claimAbandon + concedePendingAbandons cierran la partida con derrota del que se fue', async () => {
    const mid = await startMatch(alice, bob);
    await claimAbandon(mid, alice.fb);
    const pending = await matchOf(alice, mid);
    expect(pending.status).toBe('active');
    expect(pending.reports[alice.uid]).toEqual({ winner: alice.uid, reason: 'abandon' });
    // El que reclamó ya no está ocupado ni vuelve a la partida al recargar.
    expect(await resumeActiveMatch(alice.uid, alice.fb)).toBeNull();
    expect(await resumeActiveMatch(bob.uid, bob.fb)).toBe(mid);

    await concedePendingAbandons(bob.uid, bob.fb);
    const m = await matchOf(bob, mid);
    expect(m.status).toBe('applied');
    expect((await userOf(bob, alice.uid)).ratings.chess.elo).toBe(1220);
    expect((await userOf(bob, bob.uid)).ratings.chess.elo).toBe(1180);
    expect(await resumeActiveMatch(bob.uid, bob.fb)).toBeNull();
  });

  it('concedePendingAbandons no toca partidas sin abandono del rival', async () => {
    const mid = await startMatch(alice, bob);
    await reportResult(mid, { winner: alice.uid, reason: 'normal' }, alice.fb);
    await concedePendingAbandons(bob.uid, bob.fb);
    expect((await matchOf(bob, mid)).status).toBe('active');
  });

  it('una partida atascada en finished se liquida con settlePendingMatches', async () => {
    const mid = await startMatch(alice, bob);
    // tx1 de ambos sin tx2 (el otro cliente se cayó entre las dos transacciones).
    await updateDoc(doc(alice.fb.db, 'matches', mid), { [`reports.${alice.uid}`]: { winner: bob.uid, reason: 'resign' } });
    await updateDoc(doc(bob.fb.db, 'matches', mid), {
      [`reports.${bob.uid}`]: { winner: bob.uid, reason: 'normal' },
      status: 'finished',
      finishedAt: serverTimestamp(),
    });
    expect((await matchOf(alice, mid)).status).toBe('finished');
    await settlePendingMatches(alice.uid, alice.fb);
    expect((await matchOf(alice, mid)).status).toBe('applied');
    expect((await userOf(alice, bob.uid)).ratings.chess.elo).toBe(1220);
    // Idempotente.
    await settlePendingMatches(bob.uid, bob.fb);
    expect((await userOf(alice, bob.uid)).ratings.chess.elo).toBe(1220);
  });

  it('dos clientes liquidando la misma partida finished a la vez: ELO aplicado una vez', async () => {
    const mid = await startMatch(alice, bob);
    await updateDoc(doc(alice.fb.db, 'matches', mid), { [`reports.${alice.uid}`]: { winner: alice.uid, reason: 'normal' } });
    await updateDoc(doc(bob.fb.db, 'matches', mid), {
      [`reports.${bob.uid}`]: { winner: alice.uid, reason: 'normal' },
      status: 'finished',
      finishedAt: serverTimestamp(),
    });
    const r = await Promise.all([applyMatchElo(mid, alice.fb), applyMatchElo(mid, bob.fb)]);
    expect(r).toEqual(['applied', 'applied']);
    expect((await userOf(alice, alice.uid)).ratings.chess).toEqual({ elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 });
    expect((await userOf(alice, bob.uid)).ratings.chess).toEqual({ elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 });
  });

  it('concedePendingAbandons también liquida partidas atascadas en finished', async () => {
    const mid = await startMatch(alice, bob);
    await updateDoc(doc(alice.fb.db, 'matches', mid), { [`reports.${alice.uid}`]: { winner: 'draw', reason: 'normal' } });
    await updateDoc(doc(bob.fb.db, 'matches', mid), {
      [`reports.${bob.uid}`]: { winner: 'draw', reason: 'normal' },
      status: 'finished',
      finishedAt: serverTimestamp(),
    });
    await concedePendingAbandons(bob.uid, bob.fb);
    expect((await matchOf(alice, mid)).status).toBe('applied');
  });
});
