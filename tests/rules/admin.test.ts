import { get, ref } from 'firebase/database';
import { Timestamp, doc, getDoc, writeBatch } from 'firebase/firestore';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STUCK_ACTIVE_MS, annulMatch, getAllowlist, mirrorKey, resetAvatar, resolveDisputed, saveAllowlist, stuckMatches, watchDisputed, watchStuckCandidates } from '../../src/core/admin';
import { acceptChallenge, cancelChallenge, getChallenge, sendChallenge } from '../../src/core/challenges';
import { applyMatchElo, listMatchesOf, reportResult, watchActiveMatches } from '../../src/core/matches';
import type { FirebaseHandles } from '../../src/core/firebase';
import type { MatchDoc, UserDoc } from '../../src/core/types';
import { ensureUserDoc, saveAvatar } from '../../src/core/users';
import { cleanupEmulators, readRtdb, resetEmulators, seedAllowlist, seedDoc, signInTestUser, teardownApps, until } from './helpers/emulator-users';

let appSeq = 0;
type P = { fb: FirebaseHandles; uid: string };
async function player(email: string, name: string): Promise<P> {
  const fb = await signInTestUser(`adm-${appSeq++}`, email);
  const uid = fb.auth.currentUser!.uid;
  await ensureUserDoc({ uid, displayName: name, photoURL: null }, fb);
  return { fb, uid };
}

let admin: P, alice: P, bob: P;

beforeEach(async () => {
  await resetEmulators();
  await seedAllowlist(['admin@test.com', 'alice@test.com', 'bob@test.com'], ['admin@test.com']);
  admin = await player('admin@test.com', 'Admin');
  alice = await player('alice@test.com', 'Alice');
  bob = await player('bob@test.com', 'Bob');
});
afterEach(teardownApps);
afterAll(cleanupEmulators);

const matchOf = async (p: P, id: string) => (await getDoc(doc(p.fb.db, 'matches', id))).data() as MatchDoc;
const userOf = async (p: P, uid: string) => (await getDoc(doc(p.fb.db, 'users', uid))).data() as UserDoc;
const avatar = { skin: 1, hair: 2, hairColor: '#1f1a17', shirt: '#e63946', shorts: '#f4f1e8', number: 7, shoes: 0 } as const;

/** alice reta a bob, bob acepta, y reportan ganadores distintos → disputed. */
async function disputedMatch(): Promise<string> {
  const cid = await sendChallenge(bob.uid, 'chess', { time: '5+3' }, alice.fb);
  const mid = await acceptChallenge(cid, bob.fb);
  await reportResult(mid, { winner: alice.uid, reason: 'normal' }, alice.fb);
  expect(await reportResult(mid, { winner: bob.uid, reason: 'normal' }, bob.fb)).toBe('disputed');
  return mid;
}

describe('saveAllowlist', () => {
  it('guarda en minúsculas, sin espacios ni duplicados, y añade los admins a emails', async () => {
    await saveAllowlist(['  Admin@Test.com', 'alice@test.com', 'ALICE@test.com', '', 'bob@test.com'], ['admin@test.com', 'Boss@Test.com '], admin.fb);
    const snap = await getDoc(doc(admin.fb.db, 'config', 'allowlist'));
    expect(snap.data()).toEqual({
      emails: ['admin@test.com', 'alice@test.com', 'bob@test.com', 'boss@test.com'],
      admins: ['admin@test.com', 'boss@test.com'],
    });
  });

  it('el admin no puede quitarse a sí mismo (ni de emails ni de admins)', async () => {
    await expect(saveAllowlist(['alice@test.com'], ['alice@test.com'], admin.fb)).rejects.toThrow('self-removal');
    await expect(saveAllowlist(['admin@test.com', 'alice@test.com'], [], admin.fb)).rejects.toThrow('self-removal');
    // Sigue igual
    expect((await getAllowlist(admin.fb)).admins).toEqual(['admin@test.com']);
  });

  it('un no admin no puede', async () => {
    await expect(saveAllowlist(['alice@test.com'], ['alice@test.com'], alice.fb)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('mirrorKey: minúsculas y todos los puntos cambiados por comas', () => {
    expect(mirrorKey(' Ana.Maria.Lopez@Mail.Example.com ')).toBe('ana,maria,lopez@mail,example,com');
  });

  it('escribe también el espejo de RTDB (nodos enteros) para gatear la presencia', async () => {
    await saveAllowlist(['admin@test.com', 'Carol.X@Test.com'], ['admin@test.com', 'boss@test.com'], admin.fb);
    expect(await readRtdb('allowlist')).toEqual({
      'admin@test,com': true,
      'carol,x@test,com': true,
      'boss@test,com': true,
    });
    expect(await readRtdb('admins')).toEqual({ 'admin@test,com': true, 'boss@test,com': true });
    // alice y bob ya no están en el espejo: fuera también de la presencia.
    await expect(get(ref(alice.fb.rtdb, 'status'))).rejects.toThrow();
  });
});

describe('resetAvatar', () => {
  it('el admin deja el avatar a null y el usuario puede crear uno nuevo', async () => {
    await saveAvatar(alice.uid, avatar, alice.fb);
    await resetAvatar(alice.uid, admin.fb);
    expect((await userOf(alice, alice.uid)).avatar).toBeNull();
    await saveAvatar(alice.uid, { ...avatar, number: 9 }, alice.fb);
    expect((await userOf(alice, alice.uid)).avatar?.number).toBe(9);
  });

  it('un no admin no puede reiniciar el de otro', async () => {
    await saveAvatar(alice.uid, avatar, alice.fb);
    await expect(resetAvatar(alice.uid, bob.fb)).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('resolveDisputed', () => {
  it('victoria: aplica el ELO exacto a los dos una sola vez', async () => {
    const mid = await disputedMatch();
    await resolveDisputed(mid, alice.uid, admin.fb);
    const m = await matchOf(admin, mid);
    expect(m.status).toBe('applied');
    expect(m.resolution).toBe(alice.uid);
    expect(m.eloDelta).toEqual({ [alice.uid]: 20, [bob.uid]: -20 });
    const a = await userOf(admin, alice.uid);
    const b = await userOf(admin, bob.uid);
    expect(a.ratings.chess).toEqual({ elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 });
    expect(b.ratings.chess).toEqual({ elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 });
    expect(a.lastMatchId).toBe(mid);
    expect(b.lastMatchId).toBe(mid);
    // Segunda resolución: ya no está en disputa, no cambia nada.
    await expect(resolveDisputed(mid, bob.uid, admin.fb)).rejects.toThrow('match-not-disputed');
    expect((await userOf(admin, alice.uid)).ratings.chess?.elo).toBe(1220);
  });

  it('tablas: Δ 0 y una tabla para cada uno, con ratings previos distintos', async () => {
    await seedDoc(`users/${bob.uid}`, {
      ...(await userOf(admin, bob.uid)),
      ratings: { chess: { elo: 1400, games: 12, wins: 8, losses: 4, draws: 0 } },
    });
    const mid = await disputedMatch();
    await resolveDisputed(mid, 'draw', admin.fb);
    const m = await matchOf(admin, mid);
    // alice 1200 (K 40) vs bob 1400 (K 32): E_a = 0,2403 → +10; E_b = 0,7597 → −8.
    expect(m.eloDelta).toEqual({ [alice.uid]: 10, [bob.uid]: -8 });
    expect(m.resolution).toBe('draw');
    expect((await userOf(admin, alice.uid)).ratings.chess).toEqual({ elo: 1210, games: 1, wins: 0, losses: 0, draws: 1 });
    expect((await userOf(admin, bob.uid)).ratings.chess).toEqual({ elo: 1392, games: 13, wins: 8, losses: 4, draws: 1 });
  });

  it('la resolución escrita a mano debe coincidir con el Δ; un jugador no puede escribirla', async () => {
    const mid = await disputedMatch();
    const write = (fb: FirebaseHandles, resolution: string) => {
      const b = writeBatch(fb.db);
      b.update(doc(fb.db, 'matches', mid), { status: 'applied', eloDelta: { [alice.uid]: 20, [bob.uid]: -20 }, resolution });
      b.update(doc(fb.db, 'users', alice.uid), { 'ratings.chess': { elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 }, lastMatchId: mid });
      b.update(doc(fb.db, 'users', bob.uid), { 'ratings.chess': { elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 }, lastMatchId: mid });
      return b.commit();
    };
    await expect(write(admin.fb, 'draw')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(write(admin.fb, bob.uid)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(write(alice.fb, alice.uid)).rejects.toMatchObject({ code: 'permission-denied' });
    await write(admin.fb, alice.uid);
    expect((await matchOf(admin, mid)).resolution).toBe(alice.uid);
  });

  it('falla con user-missing si falta el perfil de un jugador', async () => {
    const mid = await disputedMatch();
    await seedDoc(`matches/${mid}`, { ...(await matchOf(admin, mid)), players: [alice.uid, 'fantasma'] });
    await expect(resolveDisputed(mid, alice.uid, admin.fb)).rejects.toThrow('user-missing');
  });

  it('un no admin no puede resolver', async () => {
    const mid = await disputedMatch();
    await expect(resolveDisputed(mid, alice.uid, alice.fb)).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await matchOf(alice, mid)).status).toBe('disputed');
  });
});

describe('annulMatch', () => {
  it('el admin anula una partida en disputa sin tocar el ELO', async () => {
    const mid = await disputedMatch();
    await annulMatch(mid, admin.fb);
    expect((await matchOf(admin, mid)).status).toBe('annulled');
    expect((await userOf(admin, alice.uid)).ratings).toEqual({});
  });

  it('el admin anula una partida terminada que nadie aplicó (finished) sin tocar el ELO', async () => {
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    const mid = await acceptChallenge(cid, bob.fb);
    await seedDoc(`matches/${mid}`, {
      ...(await matchOf(admin, mid)),
      status: 'finished',
      reports: { [alice.uid]: { winner: alice.uid, reason: 'normal' }, [bob.uid]: { winner: alice.uid, reason: 'normal' } },
    });
    await annulMatch(mid, admin.fb);
    expect((await matchOf(admin, mid)).status).toBe('annulled');
    expect((await userOf(admin, alice.uid)).ratings).toEqual({});
  });

  it('un no admin no puede anular', async () => {
    const mid = await disputedMatch();
    await expect(annulMatch(mid, bob.fb)).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('listMatchesOf', () => {
  it('devuelve las partidas del jugador, la más reciente primero, con su id', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
      const mid = await acceptChallenge(cid, bob.fb);
      await reportResult(mid, { winner: alice.uid, reason: 'normal' }, alice.fb);
      await reportResult(mid, { winner: alice.uid, reason: 'normal' }, bob.fb);
      await applyMatchElo(mid, bob.fb);
      ids.push(mid);
    }
    const list = await listMatchesOf(alice.uid, 2, alice.fb);
    expect(list.map((m) => m.id)).toEqual([ids[2], ids[1]]);
    expect(list[0].players).toEqual([alice.uid, bob.uid]);
    expect(await listMatchesOf(admin.uid, 20, admin.fb)).toEqual([]);
  });
});

describe('partidas atascadas', () => {
  const ts = (ms: number) => Timestamp.fromMillis(ms);
  it('stuckMatches: activas de hace más de 1 h y terminadas sin aplicar (no las recién terminadas)', () => {
    const now = 10 * 3_600_000;
    const m = (id: string, status: string, createdAt: number, finishedAt: number | null = null) =>
      ({ id, status, createdAt: ts(createdAt), finishedAt: finishedAt === null ? null : ts(finishedAt) }) as unknown as MatchDoc & { id: string };
    const list = [
      m('nueva', 'active', now - 60_000),
      m('vieja', 'active', now - STUCK_ACTIVE_MS - 1),
      m('fin-reciente', 'finished', now - 120_000, now - 5_000),
      m('fin-viejo', 'finished', now - 3_600_000, now - 3_000_000),
      m('disputa', 'disputed', 0),
    ];
    expect(stuckMatches(list, now).map((x) => x.id)).toEqual(['vieja', 'fin-viejo']);
  });

  it('watchStuckCandidates entrega activas y terminadas; el admin las puede anular', async () => {
    let seen: Array<{ id: string; status: string }> = [];
    const stop = watchStuckCandidates((list) => (seen = list), admin.fb);
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    const mid = await acceptChallenge(cid, bob.fb);
    await seedDoc(`matches/${mid}`, { ...(await matchOf(admin, mid)), createdAt: ts(Date.now() - 2 * 3_600_000) });
    await until(() => stuckMatches(seen as never, Date.now()).map((m) => m.id), (ids) => ids.includes(mid));
    await annulMatch(mid, admin.fb);
    await until(() => seen.map((m) => m.id), (ids) => !ids.includes(mid));
    stop();
  });
});

describe('lecturas del admin', () => {
  it('getAllowlist devuelve la lista guardada', async () => {
    expect(await getAllowlist(admin.fb)).toEqual({
      emails: ['admin@test.com', 'alice@test.com', 'bob@test.com'],
      admins: ['admin@test.com'],
    });
  });

  it('watchDisputed entrega las partidas en disputa y las quita al resolverlas', async () => {
    let seen: Array<{ id: string }> = [];
    const stop = watchDisputed((list) => (seen = list), admin.fb);
    const mid = await disputedMatch();
    await until(() => seen.map((m) => m.id), (ids) => ids.length === 1 && ids[0] === mid);
    await annulMatch(mid, admin.fb);
    await until(() => seen.length, (n) => n === 0);
    stop();
  });
});

describe('lecturas para la interfaz', () => {
  it('getChallenge devuelve el reto aceptado con su partida; cancelar uno aceptado falla', async () => {
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    const mid = await acceptChallenge(cid, bob.fb);
    await expect(cancelChallenge(cid, alice.fb)).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await getChallenge(cid, alice.fb)).toMatchObject({ id: cid, status: 'accepted', matchId: mid });
    expect(await getChallenge('nope', alice.fb)).toBeNull();
  });

  it('watchActiveMatches entrega la partida activa sin mi reporte y la quita al reportar', async () => {
    let seen: Array<{ id: string }> = [];
    const stop = watchActiveMatches(alice.uid, (l) => (seen = l), alice.fb);
    const cid = await sendChallenge(bob.uid, 'chess', {}, alice.fb);
    const mid = await acceptChallenge(cid, bob.fb);
    await until(() => seen.map((m) => m.id), (ids) => ids.length === 1 && ids[0] === mid);
    await reportResult(mid, { winner: bob.uid, reason: 'resign' }, alice.fb);
    await until(() => seen.length, (n) => n === 0);
    stop();
  });
});
