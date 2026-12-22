import { Timestamp, deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acceptChallenge, sendChallenge } from '../../src/core/challenges';
import type { FirebaseHandles } from '../../src/core/firebase';
import { reportResult } from '../../src/core/matches';
import {
  adminSetWinner,
  advanceByDeadline,
  advanceByRace,
  cancelTournament,
  closeAndDraw,
  createTournament,
  joinTournament,
  leaveTournament,
  listFinishedTournaments,
  tournamentChallengeOptions,
  watchLatestChampion,
  watchOpenTournament,
  type SlotWithId,
  type TournamentWithId,
} from '../../src/core/tournaments';
import type { ChallengeDoc, SlotDoc, TournamentDoc } from '../../src/core/types';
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
type P = { fb: FirebaseHandles; uid: string; name: string };

/** Entra y deja el perfil con ese ELO de carreras (saltándose las reglas). */
async function player(email: string, name: string, elo: number): Promise<P> {
  const fb = await signInTestUser(`tor-${appSeq++}`, email);
  const uid = fb.auth.currentUser!.uid;
  await ensureUserDoc({ uid, displayName: name, photoURL: null }, fb);
  await seedDoc(`users/${uid}`, {
    uid, name, photoURL: null, avatar: null, lastMatchId: null, createdAt: Timestamp.now(),
    ratings: { racing: { elo, games: 12, wins: 6, losses: 6, draws: 0 } },
  });
  return { fb, uid, name };
}

// Cabezas de serie por ELO: Ana 1, Beto 2, Bea 3, Dani 4. Mario es el admin y no juega.
let mario: P, ana: P, beto: P, bea: P, dani: P;

beforeEach(async () => {
  await resetEmulators();
  const emails = ['mario@example.com', 'ana@example.com', 'beto@example.com', 'bea@example.com', 'dani@example.com'];
  await seedAllowlist(emails, ['mario@example.com']);
  mario = await player('mario@example.com', 'Mario', 1500);
  ana = await player('ana@example.com', 'Ana', 1400);
  beto = await player('beto@example.com', 'Beto', 1300);
  bea = await player('bea@example.com', 'Bea', 1250);
  dani = await player('dani@example.com', 'Dani', 1200);
});
afterEach(teardownApps);
afterAll(cleanupEmulators);

const denied = { code: 'permission-denied' };
const tourOf = async (tid: string) => (await getDoc(doc(mario.fb.db, 'tournaments', tid))).data() as TournamentDoc;
const slotOf = async (tid: string, sid: string): Promise<SlotWithId> =>
  ({ ...((await getDoc(doc(mario.fb.db, 'tournaments', tid, 'slots', sid))).data() as SlotDoc), id: sid });

/** Torneo con esos inscritos (en ese orden), ya sorteado. */
async function drawn(players: P[]): Promise<string> {
  const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
  for (const p of players) await joinTournament(tid, p.fb);
  await closeAndDraw(tid, mario.fb);
  return tid;
}

/** El primero reta al segundo con las opciones del cruce y el segundo acepta: id de la partida. */
async function tourMatch(tid: string, sid: string, from: P, to: P): Promise<string> {
  const cid = await sendChallenge(to.uid, 'racing', tournamentChallengeOptions(tid, await slotOf(tid, sid)), from.fb);
  return acceptChallenge(cid, to.fb);
}

/** Carrera completa del cruce: los dos reportan `winner` (uid o 'draw'). */
async function race(tid: string, sid: string, from: P, to: P, winner: string): Promise<string> {
  const mid = await tourMatch(tid, sid, from, to);
  await reportResult(mid, { winner, reason: 'normal' }, from.fb);
  await reportResult(mid, { winner, reason: 'normal' }, to.fb);
  return mid;
}

/** Reescribe un cruce saltándose las reglas (para preparar plazos vencidos o partidas anotadas). */
async function patchSlot(tid: string, sid: string, patch: Partial<SlotDoc>): Promise<void> {
  const { id: _id, ...s } = await slotOf(tid, sid);
  await seedDoc(`tournaments/${tid}/slots/${sid}`, { ...s, ...patch });
}

/** Partida de carreras ya terminada, sembrada sin reglas. */
async function seedRaceMatch(mid: string, players: [string, string], options: Record<string, string>, extra: Record<string, unknown> = {}) {
  const w = players[0];
  await seedDoc(`matches/${mid}`, {
    game: 'racing', players, options, challengeId: 'c-' + mid, status: 'applied',
    reports: { [players[0]]: { winner: w, reason: 'normal' }, [players[1]]: { winner: w, reason: 'normal' } },
    eloDelta: { [players[0]]: 10, [players[1]]: -10 }, createdAt: Timestamp.now(), finishedAt: Timestamp.now(),
    ...extra,
  });
}

/**
 * Escritura a mano del avance (sin la lógica del cliente): fija winner/how en
 * `sid` y coloca al ganador en `r1-<⌊i/2⌋>` del lado `side` de un cuadro de 4.
 */
async function rawDecide(p: P, tid: string, sid: string, winner: string, how: string, side: 'a' | 'b', next = 'r1-0') {
  const s = await slotOf(tid, sid);
  const seed = winner === s.a ? s.seedA : s.seedB;
  const elo = winner === s.a ? s.eloA : s.eloB;
  const b = writeBatch(p.fb.db);
  b.update(doc(p.fb.db, 'tournaments', tid, 'slots', sid), { winner, how });
  b.update(doc(p.fb.db, 'tournaments', tid, 'slots', next), side === 'a'
    ? { a: winner, seedA: seed, eloA: elo }
    : { b: winner, seedB: seed, eloB: elo });
  await b.commit();
}

describe('crear e inscribirse', () => {
  it('el admin crea el torneo; otro jugador no', async () => {
    const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
    const t = await tourOf(tid);
    expect(t).toMatchObject({ name: 'Copa de Navidad', game: 'racing', status: 'signup', createdBy: mario.uid, roundDays: 3, size: null, champion: null, finishedAt: null });
    const days = (t.signupUntil.toMillis() - t.createdAt.toMillis()) / 86_400_000;
    expect(days).toBeGreaterThan(1.9);
    expect(days).toBeLessThan(2.1);
    // Ana no puede crear (ni a través de la función, que ve el abierto, ni a mano).
    await expect(setDoc(doc(ana.fb.db, 'tournaments', 'falso'), { ...t, createdBy: ana.uid, createdAt: serverTimestamp() })).rejects.toMatchObject(denied);
  });

  it('no se crea un segundo torneo mientras hay uno abierto', async () => {
    await createTournament('Copa de Navidad', 2, 3, mario.fb);
    await expect(createTournament('Copa de Reyes', 2, 3, mario.fb)).rejects.toThrow('tournament-open');
  });

  it('apuntarse y borrarse: el propio sí, el ajeno no; con el torneo en marcha, nadie', async () => {
    const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
    await joinTournament(tid, ana.fb);
    await joinTournament(tid, beto.fb);
    expect((await getDoc(doc(mario.fb.db, 'tournaments', tid, 'entries', ana.uid))).data()).toMatchObject({ uid: ana.uid });
    // Ana no apunta ni borra a otros.
    await expect(setDoc(doc(ana.fb.db, 'tournaments', tid, 'entries', bea.uid), { uid: bea.uid, at: serverTimestamp() })).rejects.toMatchObject(denied);
    await expect(deleteDoc(doc(ana.fb.db, 'tournaments', tid, 'entries', beto.uid))).rejects.toMatchObject(denied);
    await leaveTournament(tid, ana.fb);
    expect((await getDoc(doc(mario.fb.db, 'tournaments', tid, 'entries', ana.uid))).exists()).toBe(false);
    await joinTournament(tid, ana.fb);
    await closeAndDraw(tid, mario.fb);
    await expect(joinTournament(tid, bea.fb)).rejects.toMatchObject(denied);
    await expect(leaveTournament(tid, ana.fb)).rejects.toMatchObject(denied);
  });
});

describe('sorteo', () => {
  it('solo el admin sortea; el cuadro sale de los ELO y la final es en el GP Fernando Alonso', async () => {
    const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
    for (const p of [dani, bea, ana, beto]) await joinTournament(tid, p.fb);
    await expect(closeAndDraw(tid, ana.fb)).rejects.toMatchObject(denied);
    await closeAndDraw(tid, mario.fb);
    const t = await tourOf(tid);
    expect(t.status).toBe('running');
    expect(t.size).toBe(4);
    const s0 = await slotOf(tid, 'r0-0');
    const s1 = await slotOf(tid, 'r0-1');
    const f = await slotOf(tid, 'r1-0');
    expect([s0.a, s0.b, s0.seedA, s0.seedB, s0.eloA, s0.eloB]).toEqual([ana.uid, dani.uid, 1, 4, 1400, 1200]);
    expect([s1.a, s1.b]).toEqual([beto.uid, bea.uid]);
    expect(f.circuit).toBe('alonso');
    expect(f.a).toBeNull();
    expect(s0.startedAt).not.toBeNull();
    const days = (s0.deadline!.toMillis() - s0.startedAt!.toMillis()) / 86_400_000;
    expect(Math.abs(days - 3)).toBeLessThan(0.05);
    expect(f.startedAt).toBeNull();
  });

  it('con 3 inscritos la mejor cabeza pasa exenta a la final', async () => {
    const tid = await drawn([ana, beto, bea]);
    const s0 = await slotOf(tid, 'r0-0');
    expect([s0.winner, s0.how, s0.b, s0.startedAt]).toEqual([ana.uid, 'bye', null, null]);
    const f = await slotOf(tid, 'r1-0');
    expect([f.a, f.seedA, f.eloA, f.b, f.startedAt]).toEqual([ana.uid, 1, 1400, null, null]);
  });

  it('con 2 exentos en la segunda ronda, el cruce empieza al sortear', async () => {
    // 5 inscritos → 8 plazas: las 3 mejores cabezas exentas; r1-0 = 1 contra el ganador de 4–5, r1-1 = 3 contra 2.
    const tid = await drawn([ana, beto, bea, dani, mario]);
    const r11 = await slotOf(tid, 'r1-1');
    expect(r11.a).not.toBeNull();
    expect(r11.b).not.toBeNull();
    expect(r11.startedAt).not.toBeNull();
    expect(r11.deadline).not.toBeNull();
  });

  it('con 9 inscritos: 16 plazas, 7 exentos y los cruces de octavos completos ya empiezan', async () => {
    const extra = ['eva', 'fede', 'gala', 'hugo'];
    await seedAllowlist([...['mario', 'ana', 'beto', 'bea', 'dani'], ...extra].map((n) => `${n}@example.com`), ['mario@example.com']);
    const more: P[] = [];
    for (const [i, n] of extra.entries()) more.push(await player(`${n}@example.com`, n, 1100 - i * 10));
    const tid = await drawn([ana, beto, bea, dani, mario, ...more]);
    expect((await tourOf(tid)).size).toBe(16);
    const slots = await Promise.all(Array.from({ length: 15 }, (_, i) => {
      const round = i < 8 ? 0 : i < 12 ? 1 : i < 14 ? 2 : 3;
      const index = i - [0, 8, 12, 14][round]!;
      return slotOf(tid, `r${round}-${index}`);
    }));
    expect(slots.filter((s) => s.how === 'bye')).toHaveLength(7);
    // Octavos (ronda 1): 3 completos por exenciones (empiezan ya) y 1 esperando al ganador del único cruce de la ronda 0.
    const r1 = slots.filter((s) => s.round === 1);
    expect(r1.filter((s) => s.startedAt !== null)).toHaveLength(3);
    expect(slots.find((s) => s.round === 3)!.circuit).toBe('alonso');
  });

  it('con menos de 2 inscritos no se sortea', async () => {
    const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
    await joinTournament(tid, ana.fb);
    await expect(closeAndDraw(tid, mario.fb)).rejects.toThrow();
    expect((await tourOf(tid)).status).toBe('signup');
  });
});

describe('retos del cruce', () => {
  it('aceptar el reto anota la partida en el cruce', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const mid = await tourMatch(tid, 'r0-0', dani, ana);
    expect((await slotOf(tid, 'r0-0')).matchId).toBe(mid);
  });

  it('un no-jugador del cruce, otro circuito, otras claves o un cruce decidido → el reto se rechaza', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const s = await slotOf(tid, 'r0-0');
    const opts = tournamentChallengeOptions(tid, s);
    expect(opts).toEqual({ circuit: s.circuit, tournament: tid, slot: 'r0-0' });
    await expect(sendChallenge(ana.uid, 'racing', opts, bea.fb)).rejects.toMatchObject(denied);
    await expect(sendChallenge(bea.uid, 'racing', opts, ana.fb)).rejects.toMatchObject(denied);
    const other = s.circuit === 'monaco' ? 'rovaniemi' : 'monaco';
    await expect(sendChallenge(ana.uid, 'racing', { ...opts, circuit: other }, dani.fb)).rejects.toMatchObject(denied);
    await expect(sendChallenge(ana.uid, 'racing', { ...opts, laps: '9' }, dani.fb)).rejects.toMatchObject(denied);
    await expect(sendChallenge(ana.uid, 'chess', opts, dani.fb)).rejects.toMatchObject(denied);
    // Un reto normal sigue funcionando igual.
    await sendChallenge(bea.uid, 'racing', { circuit: 'monaco' }, ana.fb);
    await adminSetWinner(tid, 'r0-0', ana.uid, mario.fb);
    await expect(sendChallenge(ana.uid, 'racing', opts, dani.fb)).rejects.toMatchObject(denied);
  });

  it('crear la partida de un reto del cruce sin anotarla en el cruce → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const cid = await sendChallenge(ana.uid, 'racing', tournamentChallengeOptions(tid, await slotOf(tid, 'r0-0')), dani.fb);
    const c = (await getDoc(doc(ana.fb.db, 'challenges', cid))).data() as ChallengeDoc;
    const b = writeBatch(ana.fb.db);
    const mref = doc(ana.fb.db, 'matches', 'sin-anotar');
    b.update(doc(ana.fb.db, 'challenges', cid), { status: 'accepted', matchId: mref.id });
    b.set(mref, {
      game: 'racing', players: [c.from, c.to], options: c.options, challengeId: cid, status: 'active',
      reports: {}, eloDelta: null, createdAt: serverTimestamp(), finishedAt: null,
    });
    await expect(b.commit()).rejects.toMatchObject(denied);
  });

  it('aceptar un reto de un cruce que se decidió mientras tanto: lo rechaza y no crea partida', async () => {
    const tid = await drawn([ana, beto]);
    const cid = await sendChallenge(ana.uid, 'racing', tournamentChallengeOptions(tid, await slotOf(tid, 'r0-0')), beto.fb);
    await adminSetWinner(tid, 'r0-0', ana.uid, mario.fb);
    await expect(acceptChallenge(cid, ana.fb)).rejects.toThrow('tournament-slot-closed');
    expect(((await getDoc(doc(ana.fb.db, 'challenges', cid))).data() as ChallengeDoc).status).toBe('declined');
    expect((await slotOf(tid, 'r0-0')).matchId).toBeNull();
  });

  it('con la partida anotada ya ganada no se puede anotar otra', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    // Mientras la anotada está en curso, el reto ni se envía.
    const opts = tournamentChallengeOptions(tid, await slotOf(tid, 'r0-0'));
    const m1 = await tourMatch(tid, 'r0-0', dani, ana);
    await expect(sendChallenge(ana.uid, 'racing', opts, dani.fb)).rejects.toMatchObject(denied);
    await reportResult(m1, { winner: dani.uid, reason: 'normal' }, dani.fb);
    await reportResult(m1, { winner: dani.uid, reason: 'normal' }, ana.fb);
    // Ya ganada (sin avanzar todavía): tampoco.
    await expect(sendChallenge(ana.uid, 'racing', opts, dani.fb)).rejects.toMatchObject(denied);
    expect((await slotOf(tid, 'r0-0')).winner).toBeNull();
  });
});

describe('avance por carrera', () => {
  it('el ganador pasa al lado que toca y el cruce siguiente empieza al completarse', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const m0 = await race(tid, 'r0-0', dani, ana, dani.uid);
    await advanceByRace(tid, 'r0-0', bea.fb); // cualquiera puede escribirlo
    const s0 = await slotOf(tid, 'r0-0');
    expect([s0.winner, s0.how, s0.matchId]).toEqual([dani.uid, 'race', m0]);
    let f = await slotOf(tid, 'r1-0');
    expect([f.a, f.seedA, f.eloA, f.startedAt]).toEqual([dani.uid, 4, 1200, null]);

    await race(tid, 'r0-1', beto, bea, bea.uid);
    await advanceByRace(tid, 'r0-1', beto.fb);
    f = await slotOf(tid, 'r1-0');
    expect([f.b, f.seedB, f.eloB]).toEqual([bea.uid, 3, 1250]);
    expect(f.startedAt).not.toBeNull();
    expect(f.deadline).not.toBeNull();
  });

  it('la final decide el campeón y termina el torneo', async () => {
    const tid = await drawn([ana, beto]);
    await race(tid, 'r0-0', beto, ana, beto.uid);
    await advanceByRace(tid, 'r0-0', ana.fb);
    const t = await tourOf(tid);
    expect([t.status, t.champion]).toEqual(['finished', beto.uid]);
    expect(t.finishedAt).not.toBeNull();
    const done = await listFinishedTournaments(ana.fb);
    expect(done.map((x) => [x.id, x.champion])).toEqual([[tid, beto.uid]]);
  });

  it('un empate no decide: el cruce sigue pendiente y se anota otra carrera', async () => {
    const tid = await drawn([ana, beto]);
    await race(tid, 'r0-0', beto, ana, 'draw');
    await advanceByRace(tid, 'r0-0', ana.fb);
    expect((await slotOf(tid, 'r0-0')).winner).toBeNull();
    // A mano tampoco: un empate no tiene ganador.
    await expect(updateDoc(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r0-0'), { winner: ana.uid, how: 'race' })).rejects.toMatchObject(denied);
    const m2 = await race(tid, 'r0-0', ana, beto, ana.uid);
    expect((await slotOf(tid, 'r0-0')).matchId).toBe(m2);
    await advanceByRace(tid, 'r0-0', beto.fb);
    expect((await tourOf(tid)).champion).toBe(ana.uid);
  });

  it('dos avances seguidos o a la vez: el segundo no cambia nada', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-0', dani, ana, ana.uid);
    await race(tid, 'r0-1', beto, bea, beto.uid);
    await Promise.all([advanceByRace(tid, 'r0-0', ana.fb), advanceByRace(tid, 'r0-0', dani.fb)]);
    const once = await slotOf(tid, 'r1-0');
    await advanceByRace(tid, 'r0-0', ana.fb);
    expect(await slotOf(tid, 'r1-0')).toEqual(once);
    await Promise.all([advanceByRace(tid, 'r0-1', beto.fb), advanceByRace(tid, 'r0-1', bea.fb)]);
    const f = await slotOf(tid, 'r1-0');
    expect([f.a, f.b]).toEqual([ana.uid, beto.uid]);
    const started = f.startedAt!.toMillis();
    await advanceByRace(tid, 'r0-1', bea.fb);
    expect((await slotOf(tid, 'r1-0')).startedAt!.toMillis()).toBe(started);
  });

  it('dos cruces hermanos avanzados a la vez: los dos quedan decididos y el siguiente completo', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-0', dani, ana, ana.uid);
    await race(tid, 'r0-1', beto, bea, bea.uid);
    const results = await Promise.allSettled([advanceByRace(tid, 'r0-0', ana.fb), advanceByRace(tid, 'r0-1', beto.fb)]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect((await slotOf(tid, 'r0-0')).winner).toBe(ana.uid);
    expect((await slotOf(tid, 'r0-1')).winner).toBe(bea.uid);
    const f = await slotOf(tid, 'r1-0');
    expect([f.a, f.b]).toEqual([ana.uid, bea.uid]);
    expect(f.startedAt).not.toBeNull();
    expect(f.deadline).not.toBeNull();
  });

  it('partida anotada de otro cruce, de otro circuito, fuera del torneo o en disputa → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const s = await slotOf(tid, 'r0-0');
    const players: [string, string] = [ana.uid, dani.uid];
    const good = { circuit: s.circuit, tournament: tid, slot: 'r0-0' };
    const other = s.circuit === 'monaco' ? 'rovaniemi' : 'monaco';
    const cases: Array<[string, Record<string, string>, Record<string, unknown>]> = [
      ['otro-cruce', { ...good, slot: 'r0-1' }, {}],
      ['otro-circuito', { ...good, circuit: other }, {}],
      ['otro-torneo', { ...good, tournament: 'otro' }, {}],
      ['fuera', { circuit: s.circuit }, {}],
      ['en-disputa', good, { status: 'disputed', reports: { [ana.uid]: { winner: ana.uid, reason: 'normal' }, [dani.uid]: { winner: dani.uid, reason: 'normal' } } }],
      ['activa', good, { status: 'active', reports: {} }],
      ['otros-jugadores', good, { players: [ana.uid, bea.uid] }],
    ];
    for (const [mid, options, extra] of cases) {
      await seedRaceMatch(mid, extra.players as [string, string] ?? players, options, extra);
      await patchSlot(tid, 'r0-0', { matchId: mid });
      await expect(rawDecide(ana, tid, 'r0-0', ana.uid, 'race', 'a'), mid).rejects.toMatchObject(denied);
    }
    // La misma partida, bien hecha, sí vale (el arnés de la prueba es correcto).
    await seedRaceMatch('buena', players, good);
    await patchSlot(tid, 'r0-0', { matchId: 'buena' });
    await rawDecide(ana, tid, 'r0-0', ana.uid, 'race', 'a');
    expect((await slotOf(tid, 'r0-0')).winner).toBe(ana.uid);
  });

  it('anotar a mano una partida ajena o ya existente → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    const s = await slotOf(tid, 'r0-0');
    await seedRaceMatch('vieja', [ana.uid, dani.uid], { circuit: s.circuit, tournament: tid, slot: 'r0-0' });
    await expect(updateDoc(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r0-0'), { matchId: 'vieja' })).rejects.toMatchObject(denied);
  });

  it('colocar al ganador en el lado equivocado o con otra cabeza → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-0', dani, ana, ana.uid);
    await expect(rawDecide(ana, tid, 'r0-0', ana.uid, 'race', 'b')).rejects.toMatchObject(denied);
    // Sin colocarlo en el siguiente tampoco.
    await expect(updateDoc(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r0-0'), { winner: ana.uid, how: 'race' })).rejects.toMatchObject(denied);
    // Con la cabeza o el ELO de otro.
    for (const wrong of [{ seedA: 4, eloA: 1400 }, { seedA: 1, eloA: 1200 }]) {
      const b = writeBatch(ana.fb.db);
      b.update(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r0-0'), { winner: ana.uid, how: 'race' });
      b.update(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r1-0'), { a: ana.uid, ...wrong });
      await expect(b.commit(), JSON.stringify(wrong)).rejects.toMatchObject(denied);
    }
    // Un perdedor no se coloca a sí mismo.
    await expect(rawDecide(dani, tid, 'r0-0', dani.uid, 'race', 'a')).rejects.toMatchObject(denied);
    await advanceByRace(tid, 'r0-0', dani.fb);
    expect((await slotOf(tid, 'r1-0')).a).toBe(ana.uid);
  });

  it('el campeón y finished solo con la final decidida en el mismo lote', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await expect(updateDoc(doc(ana.fb.db, 'tournaments', tid), { status: 'finished', champion: ana.uid, finishedAt: serverTimestamp() })).rejects.toMatchObject(denied);
    await expect(updateDoc(doc(mario.fb.db, 'tournaments', tid), { status: 'finished', champion: ana.uid, finishedAt: serverTimestamp() })).rejects.toMatchObject(denied);
    // Decidir una semifinal no permite coronar a nadie.
    await race(tid, 'r0-0', dani, ana, ana.uid);
    const s = await slotOf(tid, 'r0-0');
    const b = writeBatch(ana.fb.db);
    b.update(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r0-0'), { winner: ana.uid, how: 'race' });
    b.update(doc(ana.fb.db, 'tournaments', tid, 'slots', 'r1-0'), { a: ana.uid, seedA: s.seedA, eloA: s.eloA });
    b.update(doc(ana.fb.db, 'tournaments', tid), { status: 'finished', champion: ana.uid, finishedAt: serverTimestamp() });
    await expect(b.commit()).rejects.toMatchObject(denied);
  });
});

describe('plazo', () => {
  const past = () => Timestamp.fromMillis(Date.now() - 60_000);

  it('antes de tiempo → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await expect(advanceByDeadline(tid, 'r0-1', bea.fb)).rejects.toMatchObject(denied);
    expect((await slotOf(tid, 'r0-1')).winner).toBeNull();
  });

  it('vencido y sin partida: pasa el de más ELO, lo pulse quien lo pulse de los dos', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await patchSlot(tid, 'r0-1', { deadline: past() });
    // Un tercero no puede.
    await expect(advanceByDeadline(tid, 'r0-1', ana.fb)).rejects.toMatchObject(denied);
    await advanceByDeadline(tid, 'r0-1', bea.fb);
    const s = await slotOf(tid, 'r0-1');
    expect([s.winner, s.how]).toEqual([beto.uid, 'deadline']);
    expect((await slotOf(tid, 'r1-0')).b).toBe(beto.uid);
  });

  it('a igual ELO pasa la mejor cabeza; el admin también puede pulsarlo', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await patchSlot(tid, 'r0-1', { deadline: past(), eloA: 1250, eloB: 1250 });
    await advanceByDeadline(tid, 'r0-1', mario.fb);
    expect((await slotOf(tid, 'r0-1')).winner).toBe(beto.uid);
  });

  it('eligiendo al de menos ELO → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await patchSlot(tid, 'r0-1', { deadline: past() });
    await expect(rawDecide(bea, tid, 'r0-1', bea.uid, 'deadline', 'b')).rejects.toMatchObject(denied);
  });

  it('con la carrera ya corrida (partida anotada) → rechazado, aunque haya vencido', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-1', beto, bea, bea.uid);
    await patchSlot(tid, 'r0-1', { deadline: past() });
    await expect(advanceByDeadline(tid, 'r0-1', beto.fb)).rejects.toMatchObject(denied);
    await advanceByRace(tid, 'r0-1', beto.fb);
    expect((await slotOf(tid, 'r0-1')).winner).toBe(bea.uid);
  });

  it('con una carrera en curso anotada → rechazado', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await tourMatch(tid, 'r0-1', beto, bea);
    await patchSlot(tid, 'r0-1', { deadline: past() });
    await expect(advanceByDeadline(tid, 'r0-1', beto.fb)).rejects.toMatchObject(denied);
  });

  it('con la anotada terminada en empate sí vale', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-1', beto, bea, 'draw');
    await patchSlot(tid, 'r0-1', { deadline: past() });
    await advanceByDeadline(tid, 'r0-1', bea.fb);
    expect((await slotOf(tid, 'r0-1')).winner).toBe(beto.uid);
  });
});

describe('admin', () => {
  it('fija el ganador de un cruce pendiente; un jugador no', async () => {
    const tid = await drawn([ana, beto]);
    await expect(adminSetWinner(tid, 'r0-0', ana.uid, ana.fb)).rejects.toMatchObject(denied);
    await expect(adminSetWinner(tid, 'r0-0', bea.uid, mario.fb)).rejects.toThrow();
    await adminSetWinner(tid, 'r0-0', beto.uid, mario.fb);
    const s = await slotOf(tid, 'r0-0');
    expect([s.winner, s.how]).toEqual([beto.uid, 'admin']);
    expect((await tourOf(tid)).champion).toBe(beto.uid);
  });

  it('cancela el torneo (un jugador no) y después ya no se avanza', async () => {
    const tid = await drawn([ana, beto, bea, dani]);
    await race(tid, 'r0-0', dani, ana, ana.uid);
    await expect(cancelTournament(tid, ana.fb)).rejects.toMatchObject(denied);
    await cancelTournament(tid, mario.fb);
    const t = await tourOf(tid);
    expect([t.status, t.champion]).toEqual(['cancelled', null]);
    // El cliente se niega, y las reglas también.
    await expect(advanceByRace(tid, 'r0-0', ana.fb)).rejects.toThrow('tournament-not-running');
    await expect(rawDecide(ana, tid, 'r0-0', ana.uid, 'race', 'a')).rejects.toMatchObject(denied);
    await expect(rawDecide(mario, tid, 'r0-1', beto.uid, 'admin', 'b')).rejects.toMatchObject(denied);
    // Se puede abrir otro.
    await createTournament('Copa de Reyes', 2, 3, mario.fb);
  });

  it('watchOpenTournament entrega el abierto y null cuando se cancela', async () => {
    let seen: TournamentWithId | null | undefined;
    const stop = watchOpenTournament((t) => (seen = t), ana.fb);
    await until(() => seen, (v) => v === null);
    const tid = await createTournament('Copa de Navidad', 2, 3, mario.fb);
    await until(() => seen, (v) => v?.id === tid && v.status === 'signup');
    await cancelTournament(tid, mario.fb);
    await until(() => seen, (v) => v === null);
    stop();
  });
});

describe('campeón vigente', () => {
  it('watchLatestChampion entrega el del torneo terminado más reciente (los cancelados no cuentan)', async () => {
    const at = (iso: string) => Timestamp.fromDate(new Date(iso));
    await seedDoc('tournaments/viejo', { name: 'Vieja', status: 'finished', champion: ana.uid, finishedAt: at('2026-10-01') });
    await seedDoc('tournaments/cancelado', { name: 'Nula', status: 'cancelled', champion: null, finishedAt: at('2026-12-30') });
    const seen: (string | null)[] = [];
    const stop = watchLatestChampion((c) => seen.push(c), dani.fb);
    await until(() => seen.at(-1), (c) => c === ana.uid);
    await seedDoc('tournaments/nuevo', { name: 'Nueva', status: 'finished', champion: beto.uid, finishedAt: at('2026-12-20') });
    await until(() => seen.at(-1), (c) => c === beto.uid);
    stop();
  });
});
