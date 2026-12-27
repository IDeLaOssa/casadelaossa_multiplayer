import firestoreRules from '../../firestore.rules?raw';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  collection,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { AVATAR_OPTIONS } from '../../src/shared/avatar/model';

const PROJECT_ID = 'casadelaossa-multiplayer';

let env: RulesTestEnvironment;

const EMAILS = ['alice@test.com', 'bob@test.com', 'carol@test.com', 'root@test.com'];
const ADMINS = ['root@test.com', 'mallory@test.com'];

const people = {
  alice: 'Alice@Test.com', // mayúsculas: las reglas comparan en minúsculas
  bob: 'bob@test.com',
  carol: 'carol@test.com',
  root: 'root@test.com', // admin
  eve: 'eve@test.com', // fuera de la lista
  mallory: 'mallory@test.com', // en admins pero no en emails
} as const;
type Person = keyof typeof people;

function db(who: Person | null): Firestore {
  const ctx =
    who === null
      ? env.unauthenticatedContext()
      : env.authenticatedContext(who, { email: people[who], email_verified: true });
  return ctx.firestore() as unknown as Firestore;
}

async function seed(fn: (db: Firestore) => Promise<void>): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore() as unknown as Firestore);
  });
}

const VALID_AVATAR = {
  skin: 2,
  hair: 3,
  hairColor: '#aa3300',
  shirt: '#FFFFFF',
  shorts: '#000000',
  number: 10,
  shoes: 1,
};

function userDoc(uid: string, extra: Record<string, unknown> = {}) {
  return {
    uid,
    name: uid,
    photoURL: null,
    avatar: null,
    ratings: {},
    lastMatchId: null,
    createdAt: Timestamp.now(),
    ...extra,
  };
}

function matchDoc(extra: Record<string, unknown> = {}) {
  return {
    game: 'chess',
    players: ['alice', 'bob'],
    options: {},
    challengeId: 'c1',
    status: 'active',
    reports: {},
    eloDelta: null,
    createdAt: Timestamp.now(),
    finishedAt: null,
    ...extra,
  };
}

const winAlice = { winner: 'alice', reason: 'normal' };
const winBob = { winner: 'bob', reason: 'resign' };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: firestoreRules,
    },
  });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (d) => {
    await setDoc(doc(d, 'config/allowlist'), { emails: EMAILS, admins: ADMINS });
    for (const uid of ['alice', 'bob', 'carol']) await setDoc(doc(d, 'users', uid), userDoc(uid));
  });
});

describe('config/allowlist', () => {
  it('un usuario de la lista puede leerla', async () => {
    await assertSucceeds(getDoc(doc(db('alice'), 'config/allowlist')));
  });
  it('un usuario fuera de la lista no puede leerla', async () => {
    await assertFails(getDoc(doc(db('eve'), 'config/allowlist')));
  });
  it('sin sesión no se puede leer', async () => {
    await assertFails(getDoc(doc(db(null), 'config/allowlist')));
  });
  it('un usuario no admin no puede escribirla', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'config/allowlist'), { emails: [...EMAILS, 'x@test.com'] }));
  });
  it('el admin puede escribirla', async () => {
    await assertSucceeds(updateDoc(doc(db('root'), 'config/allowlist'), { emails: [...EMAILS, 'x@test.com'] }));
  });
  it('un admin que no está en emails es denegado', async () => {
    await assertFails(getDoc(doc(db('mallory'), 'config/allowlist')));
    await assertFails(updateDoc(doc(db('mallory'), 'config/allowlist'), { emails: [] }));
  });
  it('un correo sin verificar es denegado', async () => {
    const unverified = env
      .authenticatedContext('alice', { email: 'alice@test.com', email_verified: false })
      .firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(unverified, 'config/allowlist')));
  });
  it('otras colecciones no existen', async () => {
    await assertFails(getDoc(doc(db('alice'), 'otra/cosa')));
    await assertFails(setDoc(doc(db('root'), 'otra/cosa'), { a: 1 }));
  });
});

describe('users', () => {
  it('un usuario fuera de la lista no puede leer users', async () => {
    await assertFails(getDoc(doc(db('eve'), 'users/alice')));
    await assertFails(getDocs(collection(db('eve'), 'users')));
  });
  it('un usuario de la lista puede leer users', async () => {
    await assertSucceeds(getDocs(collection(db('alice'), 'users')));
  });
  it('un usuario de la lista crea su propio users/{uid}', async () => {
    await seed(async (d) => deleteDoc(doc(d, 'users/alice')));
    await assertSucceeds(
      setDoc(doc(db('alice'), 'users/alice'), { ...userDoc('alice'), photoURL: 'https://x/y.png', createdAt: serverTimestamp() }),
    );
  });
  it('un usuario fuera de la lista no puede crearse', async () => {
    await assertFails(setDoc(doc(db('eve'), 'users/eve'), { ...userDoc('eve'), createdAt: serverTimestamp() }));
  });
  it('no puede crear el de otro', async () => {
    await seed(async (d) => deleteDoc(doc(d, 'users/bob')));
    await assertFails(setDoc(doc(db('alice'), 'users/bob'), { ...userDoc('bob'), createdAt: serverTimestamp() }));
  });
  it('no puede crearse con ratings, avatar o lastMatchId', async () => {
    await seed(async (d) => deleteDoc(doc(d, 'users/alice')));
    const base = { ...userDoc('alice'), createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(db('alice'), 'users/alice'), { ...base, ratings: { chess: { elo: 3000, games: 0, wins: 0, losses: 0, draws: 0 } } }));
    await assertFails(setDoc(doc(db('alice'), 'users/alice'), { ...base, avatar: VALID_AVATAR }));
    await assertFails(setDoc(doc(db('alice'), 'users/alice'), { ...base, lastMatchId: 'm1' }));
    await assertFails(setDoc(doc(db('alice'), 'users/alice'), { ...base, extra: true }));
  });
  it('puede cambiar su nombre y foto', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), 'users/alice'), { name: 'Ali', photoURL: 'https://x/z.png' }));
  });
  it('no puede cambiar el nombre de otro', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'users/bob'), { name: 'Bobo' }));
  });
  it('pone su avatar de null a un valor válido', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), 'users/alice'), { avatar: VALID_AVATAR }));
  });
  it('admite el último peinado de la lista', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), 'users/alice'), { avatar: { ...VALID_AVATAR, hair: AVATAR_OPTIONS.hairStyles.length - 1 } }));
  });
  it('rechaza avatares inválidos', async () => {
    const bad = [
      { ...VALID_AVATAR, skin: 6 },
      { ...VALID_AVATAR, hair: -1 },
      { ...VALID_AVATAR, hair: 1.5 },
      { ...VALID_AVATAR, hair: 14 },
      { ...VALID_AVATAR, number: 100 },
      { ...VALID_AVATAR, shoes: 4 },
      { ...VALID_AVATAR, shirt: 'red' },
      { ...VALID_AVATAR, hairColor: '#12345' },
      { ...VALID_AVATAR, shorts: '#1234567' },
      { ...VALID_AVATAR, extra: 1 },
      { skin: 1 },
    ];
    for (const avatar of bad) await assertFails(updateDoc(doc(db('alice'), 'users/alice'), { avatar }));
  });
  it('cambia su avatar por otro válido, pero no lo borra ni lo deja inválido', async () => {
    await seed(async (d) => updateDoc(doc(d, 'users/alice'), { avatar: VALID_AVATAR }));
    await assertSucceeds(updateDoc(doc(db('alice'), 'users/alice'), { avatar: { ...VALID_AVATAR, skin: 0 } }));
    await assertFails(updateDoc(doc(db('alice'), 'users/alice'), { avatar: { ...VALID_AVATAR, skin: 6 } }));
    await assertFails(updateDoc(doc(db('alice'), 'users/alice'), { avatar: null }));
  });
  it('no puede cambiar el avatar de otra persona', async () => {
    await seed(async (d) => updateDoc(doc(d, 'users/alice'), { avatar: VALID_AVATAR }));
    await assertFails(updateDoc(doc(db('bob'), 'users/alice'), { avatar: { ...VALID_AVATAR, skin: 0 } }));
  });
  it('no puede colar su ELO al cambiar el avatar', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'users/alice'), { avatar: VALID_AVATAR, ratings: { chess: { elo: 3000, games: 1, wins: 1, losses: 0, draws: 0 } } }));
  });
  it('el admin pone avatar: null', async () => {
    await seed(async (d) => updateDoc(doc(d, 'users/alice'), { avatar: VALID_AVATAR }));
    await assertSucceeds(updateDoc(doc(db('root'), 'users/alice'), { avatar: null }));
  });
  it('el admin no puede poner otro avatar ni tocar más campos', async () => {
    await assertFails(updateDoc(doc(db('root'), 'users/alice'), { avatar: VALID_AVATAR }));
    await assertFails(updateDoc(doc(db('root'), 'users/alice'), { avatar: null, name: 'x' }));
  });
  it('no puede subirse el ELO sin partida', async () => {
    await assertFails(
      updateDoc(doc(db('alice'), 'users/alice'), { ratings: { chess: { elo: 2000, games: 1, wins: 1, losses: 0, draws: 0 } } }),
    );
  });
  it('no puede actualizar ratings con un lastMatchId inexistente', async () => {
    await assertFails(
      updateDoc(doc(db('alice'), 'users/alice'), {
        'ratings.chess': { elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 },
        lastMatchId: 'nope',
      }),
    );
  });
  it('no puede borrarse', async () => {
    await assertFails(deleteDoc(doc(db('alice'), 'users/alice')));
  });
});

describe('challenges', () => {
  function pending(extra: Record<string, unknown> = {}) {
    return {
      from: 'alice',
      to: 'bob',
      game: 'chess',
      options: {},
      status: 'pending',
      matchId: null,
      createdAt: Timestamp.now(),
      expiresAt: Timestamp.fromMillis(Date.now() + 30_000),
      ...extra,
    };
  }
  function newChallenge(extra: Record<string, unknown> = {}) {
    return { ...pending(), createdAt: serverTimestamp(), ...extra };
  }

  it('crea un reto propio pendiente que caduca a los 30 s', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge()));
  });
  it('rechaza retos mal formados', async () => {
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ from: 'bob', to: 'alice' })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ to: 'alice' })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ status: 'accepted' })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ matchId: 'm1' })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ createdAt: Timestamp.now() })));
    await assertFails(
      setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ expiresAt: Timestamp.fromMillis(Date.now() + 600_000) })),
    );
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ to: 'nadie' })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ extra: 1 })));
    const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 'v']));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ options: many })));
    await assertFails(setDoc(doc(db('alice'), 'challenges/c1'), newChallenge({ options: 'x' })));
  });
  it('un usuario fuera de la lista no puede retar ni leer retos', async () => {
    await assertFails(setDoc(doc(db('eve'), 'challenges/c1'), newChallenge({ from: 'eve' })));
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertFails(getDoc(doc(db('eve'), 'challenges/c1')));
  });
  it('los usuarios de la lista leen retos', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertSucceeds(getDoc(doc(db('carol'), 'challenges/c1')));
  });

  function acceptBatch(d: Firestore, matchId = 'm1', challengeId = 'c1', matchExtra: Record<string, unknown> = {}) {
    const b = writeBatch(d);
    b.update(doc(d, 'challenges', challengeId), { status: 'accepted', matchId });
    b.set(doc(d, 'matches', matchId), { ...matchDoc({ challengeId, createdAt: serverTimestamp() }), ...matchExtra });
    return b.commit();
  }

  it('el retado acepta y crea la partida en la misma escritura', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertSucceeds(acceptBatch(db('bob')));
  });
  it('no puede aceptar un reto ajeno', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertFails(acceptBatch(db('carol')));
    await assertFails(acceptBatch(db('alice')));
  });
  it('no puede aceptar un reto caducado', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) })));
    await assertFails(acceptBatch(db('bob')));
  });
  it('no puede aceptar sin crear la partida', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertFails(updateDoc(doc(db('bob'), 'challenges/c1'), { status: 'accepted', matchId: 'm1' }));
  });
  it('no puede aceptar apuntando a una partida ya existente', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'challenges/c1'), pending());
      await setDoc(doc(d, 'matches/m0'), matchDoc({ challengeId: 'c0' }));
    });
    const d = db('bob');
    const b = writeBatch(d);
    b.update(doc(d, 'challenges/c1'), { status: 'accepted', matchId: 'm0' });
    b.update(doc(d, 'matches/m0'), { 'reports.bob': winBob });
    await assertFails(b.commit());
  });
  it('la partida creada debe coincidir con el reto', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { players: ['bob', 'alice'] }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { players: ['alice', 'carol'] }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { options: { x: 'y' } }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { game: 'futsal' }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { status: 'finished' }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { reports: { bob: winBob } }));
    await assertFails(acceptBatch(db('bob'), 'm1', 'c1', { eloDelta: { alice: 0, bob: 0 } }));
  });
  it('no se puede crear una partida sin reto aceptado', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending()));
    await assertFails(setDoc(doc(db('bob'), 'matches/m1'), { ...matchDoc(), createdAt: serverTimestamp() }));
  });
  it('no se puede crear otra partida con un reto ya aceptado', async () => {
    await seed(async (d) => setDoc(doc(d, 'challenges/c1'), pending({ status: 'accepted', matchId: 'm1' })));
    await assertFails(setDoc(doc(db('bob'), 'matches/m1'), { ...matchDoc(), createdAt: serverTimestamp() }));
  });
  it('el retado rechaza, el retador cancela', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'challenges/c1'), pending());
      await setDoc(doc(d, 'challenges/c2'), pending());
    });
    await assertFails(updateDoc(doc(db('alice'), 'challenges/c1'), { status: 'declined' }));
    await assertSucceeds(updateDoc(doc(db('bob'), 'challenges/c1'), { status: 'declined' }));
    await assertFails(updateDoc(doc(db('bob'), 'challenges/c2'), { status: 'cancelled' }));
    await assertSucceeds(updateDoc(doc(db('alice'), 'challenges/c2'), { status: 'cancelled' }));
  });
  it('solo se marca caducado tras expiresAt y por uno de los dos', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'challenges/live'), pending());
      await setDoc(doc(d, 'challenges/old'), pending({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) }));
    });
    await assertFails(updateDoc(doc(db('bob'), 'challenges/live'), { status: 'expired' }));
    await assertFails(updateDoc(doc(db('carol'), 'challenges/old'), { status: 'expired' }));
    await assertSucceeds(updateDoc(doc(db('alice'), 'challenges/old'), { status: 'expired' }));
  });
  it('no cambia otros campos ni sale de un estado final', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'challenges/c1'), pending());
      await setDoc(doc(d, 'challenges/done'), pending({ status: 'declined' }));
    });
    await assertFails(updateDoc(doc(db('bob'), 'challenges/c1'), { status: 'declined', game: 'futsal' }));
    await assertFails(updateDoc(doc(db('alice'), 'challenges/c1'), { expiresAt: Timestamp.fromMillis(Date.now() + 30_000) }));
    await assertFails(updateDoc(doc(db('alice'), 'challenges/done'), { status: 'cancelled' }));
    await assertFails(deleteDoc(doc(db('alice'), 'challenges/c1')));
  });
});

describe('matches: lectura y reportes', () => {
  beforeEach(async () => {
    await seed(async (d) => setDoc(doc(d, 'matches/m1'), matchDoc()));
  });

  it('un usuario fuera de la lista no puede leer partidas', async () => {
    await assertFails(getDoc(doc(db('eve'), 'matches/m1')));
  });
  it('un usuario de la lista puede leer partidas', async () => {
    await assertSucceeds(getDoc(doc(db('carol'), 'matches/m1')));
  });
  it('un jugador escribe su reporte y la partida sigue activa', async () => {
    await assertSucceeds(updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.alice': winAlice }));
  });
  it('un jugador no puede escribir el reporte del rival', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.bob': winAlice }));
  });
  it('un tercero no puede reportar', async () => {
    await assertFails(updateDoc(doc(db('carol'), 'matches/m1'), { 'reports.carol': winAlice }));
  });
  it('rechaza reportes inválidos', async () => {
    const d = doc(db('alice'), 'matches/m1');
    await assertFails(updateDoc(d, { 'reports.alice': { winner: 'carol', reason: 'normal' } }));
    await assertFails(updateDoc(d, { 'reports.alice': { winner: 'alice', reason: 'magic' } }));
    await assertFails(updateDoc(d, { 'reports.alice': { winner: 'alice', reason: 'normal', score: 3 } }));
    await assertFails(updateDoc(d, { 'reports.alice': { winner: 'alice', reason: 'normal', extra: 1 } }));
    await assertSucceeds(updateDoc(d, { 'reports.alice': { winner: 'draw', reason: 'normal', score: '1-1' } }));
  });
  it('con un solo reporte no puede cambiar el estado', async () => {
    await assertFails(
      updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.alice': winAlice, status: 'finished', finishedAt: serverTimestamp() }),
    );
  });
  it('no puede sobrescribir su propio reporte', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { 'reports.alice': winAlice }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.alice': winBob }));
  });
  it('el segundo reporte coincidente cierra la partida como finished', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { 'reports.alice': winAlice }));
    const d = doc(db('bob'), 'matches/m1');
    await assertFails(updateDoc(d, { 'reports.bob': { winner: 'alice', reason: 'resign' } }));
    await assertFails(
      updateDoc(d, { 'reports.bob': { winner: 'alice', reason: 'resign' }, status: 'disputed', finishedAt: serverTimestamp() }),
    );
    await assertSucceeds(
      updateDoc(d, { 'reports.bob': { winner: 'alice', reason: 'resign' }, status: 'finished', finishedAt: serverTimestamp() }),
    );
  });
  it('al añadir el suyo no puede cambiar el reporte ya escrito del rival', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { 'reports.alice': winAlice }));
    await assertFails(
      updateDoc(doc(db('bob'), 'matches/m1'), {
        'reports.alice': winBob,
        'reports.bob': winBob,
        status: 'finished',
        finishedAt: serverTimestamp(),
      }),
    );
  });
  it('el segundo reporte contradictorio la pone en disputed', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { 'reports.alice': winAlice }));
    const d = doc(db('bob'), 'matches/m1');
    await assertFails(updateDoc(d, { 'reports.bob': winBob, status: 'finished', finishedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(d, { 'reports.bob': winBob, status: 'disputed', finishedAt: serverTimestamp() }));
  });
  it('no se puede reportar en una partida que no está activa', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { status: 'annulled' }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.alice': winAlice }));
  });
  it('un jugador no puede tocar otros campos', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { status: 'annulled' }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { 'reports.alice': winAlice, game: 'futsal' }));
    await assertFails(deleteDoc(doc(db('alice'), 'matches/m1')));
  });
});

describe('matches: aplicación del ELO', () => {
  const rAlice = { elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 };
  const rBob = { elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 };

  beforeEach(async () => {
    await seed(async (d) =>
      setDoc(
        doc(d, 'matches/m1'),
        matchDoc({ status: 'finished', reports: { alice: winAlice, bob: { winner: 'alice', reason: 'resign' } }, finishedAt: Timestamp.now() }),
      ),
    );
  });

  function applyBatch(
    who: Person,
    opts: { delta?: Record<string, number>; alice?: object | null; bob?: object | null; extraUser?: Person } = {},
  ) {
    const d = db(who);
    const b = writeBatch(d);
    b.update(doc(d, 'matches/m1'), { status: 'applied', eloDelta: opts.delta ?? { alice: 20, bob: -20 } });
    const a = opts.alice === undefined ? rAlice : opts.alice;
    const bo = opts.bob === undefined ? rBob : opts.bob;
    if (a) b.update(doc(d, 'users/alice'), { 'ratings.chess': a, lastMatchId: 'm1' });
    if (bo) b.update(doc(d, 'users/bob'), { 'ratings.chess': bo, lastMatchId: 'm1' });
    if (opts.extraUser)
      b.update(doc(d, 'users', opts.extraUser), { 'ratings.chess': rAlice, lastMatchId: 'm1' });
    return b.commit();
  }

  it('un jugador aplica el ELO y actualiza a los dos usuarios', async () => {
    await assertSucceeds(applyBatch('bob'));
  });
  it('funciona también partiendo de ratings previos y con tablas', async () => {
    await seed(async (d) => {
      await updateDoc(doc(d, 'matches/m1'), { reports: { alice: { winner: 'draw', reason: 'normal' }, bob: { winner: 'draw', reason: 'normal' } } });
      await updateDoc(doc(d, 'users/alice'), { ratings: { chess: { elo: 1300, games: 12, wins: 6, losses: 4, draws: 2 }, futsal: rBob } });
    });
    await assertSucceeds(
      applyBatch('alice', {
        // 1300 (12 partidas, K=32) vs 1200 (0 partidas, K=40), tablas: −4 / +6
        delta: { alice: -4, bob: 6 },
        alice: { elo: 1296, games: 13, wins: 6, losses: 4, draws: 3 },
        bob: { elo: 1206, games: 1, wins: 0, losses: 0, draws: 1 },
      }),
    );
  });
  it('no puede aplicarse sin actualizar a los usuarios', async () => {
    await assertFails(applyBatch('alice', { alice: null, bob: null }));
    await assertFails(applyBatch('alice', { bob: null }));
  });
  it('un tercero no puede aplicar ni tocar ratings con una partida en la que no juega', async () => {
    await assertFails(applyBatch('carol'));
    await assertFails(applyBatch('alice', { extraUser: 'carol' }));
  });
  it('rechaza ratings que no cuadran con eloDelta o con el resultado', async () => {
    await assertFails(applyBatch('alice', { alice: { ...rAlice, elo: 1300 } }));
    await assertFails(applyBatch('alice', { alice: { ...rAlice, games: 5 } }));
    await assertFails(applyBatch('alice', { alice: { ...rAlice, wins: 0, losses: 1 } }));
    await assertFails(applyBatch('alice', { alice: { ...rAlice, extra: 1 } }));
  });
  it('rechaza eloDelta fuera de rango o incoherente con el ganador', async () => {
    await assertFails(applyBatch('alice', { delta: { alice: 100, bob: -100 }, alice: { ...rAlice, elo: 1300 }, bob: { ...rBob, elo: 1100 } }));
    await assertFails(applyBatch('alice', { delta: { alice: -1, bob: 1 }, alice: { ...rAlice, elo: 1199 }, bob: { ...rBob, elo: 1201 } }));
    await assertFails(applyBatch('alice', { delta: { alice: 20, bob: -20, carol: 5 } }));
  });
  it('el Δ debe ser exactamente el de elo.ts', async () => {
    // 1200 vs 1200, K=40, gana alice: exactamente +20 / −20 (caso base ya probado)
    await assertFails(applyBatch('alice', { delta: { alice: 21, bob: -21 }, alice: { ...rAlice, elo: 1221 }, bob: { ...rBob, elo: 1179 } }));
    await assertFails(applyBatch('alice', { delta: { alice: 20, bob: -19 }, bob: { ...rBob, elo: 1181 } }));
  });
  it('en tablas no se puede sesgar el Δ', async () => {
    const draw = { winner: 'draw', reason: 'normal' };
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { reports: { alice: draw, bob: draw } }));
    const aDraw = { elo: 1200, games: 1, wins: 0, losses: 0, draws: 1 };
    await assertFails(
      applyBatch('alice', { delta: { alice: 40, bob: -40 }, alice: { ...aDraw, elo: 1240 }, bob: { ...aDraw, elo: 1160 } }),
    );
    await assertFails(
      applyBatch('alice', { delta: { alice: 40, bob: 40 }, alice: { ...aDraw, elo: 1240 }, bob: { ...aDraw, elo: 1240 } }),
    );
    await assertSucceeds(applyBatch('alice', { delta: { alice: 0, bob: 0 }, alice: aDraw, bob: aDraw }));
  });
  describe('1700 (20 partidas) contra 800 (20 partidas)', () => {
    const strong = { elo: 1700, games: 20, wins: 15, losses: 5, draws: 0 };
    const weak = { elo: 800, games: 20, wins: 2, losses: 18, draws: 0 };
    beforeEach(async () => {
      await seed(async (d) => {
        await updateDoc(doc(d, 'users/alice'), { ratings: { chess: strong } });
        await updateDoc(doc(d, 'users/bob'), { ratings: { chess: weak } });
      });
    });
    it('si gana el fuerte es +1 / −1 y +5 / −5 falla', async () => {
      await assertFails(
        applyBatch('bob', {
          delta: { alice: 5, bob: -5 },
          alice: { ...strong, elo: 1705, games: 21, wins: 16 },
          bob: { ...weak, elo: 795, games: 21, losses: 19 },
        }),
      );
      await assertSucceeds(
        applyBatch('bob', {
          delta: { alice: 1, bob: -1 },
          alice: { ...strong, elo: 1701, games: 21, wins: 16 },
          bob: { ...weak, elo: 799, games: 21, losses: 19 },
        }),
      );
    });
    it('si da la sorpresa el débil es +32 / −32', async () => {
      await seed(async (d) =>
        updateDoc(doc(d, 'matches/m1'), { reports: { alice: { winner: 'bob', reason: 'normal' }, bob: { winner: 'bob', reason: 'normal' } } }),
      );
      await assertFails(
        applyBatch('alice', {
          delta: { alice: -31, bob: 31 },
          alice: { ...strong, elo: 1669, games: 21, losses: 6 },
          bob: { ...weak, elo: 831, games: 21, wins: 3 },
        }),
      );
      await assertSucceeds(
        applyBatch('alice', {
          delta: { alice: -32, bob: 32 },
          alice: { ...strong, elo: 1668, games: 21, losses: 6 },
          bob: { ...weak, elo: 832, games: 21, wins: 3 },
        }),
      );
    });
  });
  it('solo se aplica una vez', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { status: 'applied', eloDelta: { alice: 20, bob: -20 } }));
    await assertFails(applyBatch('alice'));
    await assertFails(updateDoc(doc(db('alice'), 'users/alice'), { 'ratings.chess': rAlice, lastMatchId: 'm1' }));
  });
  it('una partida activa o en disputa no la aplica un jugador', async () => {
    await seed(async (d) => updateDoc(doc(d, 'matches/m1'), { status: 'disputed' }));
    await assertFails(applyBatch('alice'));
  });
  it('no puede tocar más campos al actualizar ratings', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.update(doc(d, 'matches/m1'), { status: 'applied', eloDelta: { alice: 20, bob: -20 } });
    b.update(doc(d, 'users/alice'), { 'ratings.chess': rAlice, lastMatchId: 'm1', name: 'x' });
    b.update(doc(d, 'users/bob'), { 'ratings.chess': rBob, lastMatchId: 'm1' });
    await assertFails(b.commit());
  });
});

describe('matches: administración', () => {
  const disputed = () =>
    seed(async (d) =>
      setDoc(doc(d, 'matches/m1'), matchDoc({ status: 'disputed', reports: { alice: winAlice, bob: winBob }, finishedAt: Timestamp.now() })),
    );
  function adminBatch(delta: Record<string, number>, alice: object | null, bob: object | null, resolution?: string) {
    const d = db('root');
    const b = writeBatch(d);
    b.update(doc(d, 'matches/m1'), resolution === undefined ? { status: 'applied', eloDelta: delta } : { status: 'applied', eloDelta: delta, resolution });
    if (alice) b.update(doc(d, 'users/alice'), { 'ratings.chess': alice, lastMatchId: 'm1' });
    if (bob) b.update(doc(d, 'users/bob'), { 'ratings.chess': bob, lastMatchId: 'm1' });
    return b.commit();
  }
  const r = (elo: number, wins: number, losses: number, draws: number) => ({ elo, games: 1, wins, losses, draws });

  it('el admin resuelve con tablas exactas', async () => {
    await disputed();
    await assertSucceeds(adminBatch({ alice: 0, bob: 0 }, r(1200, 0, 0, 1), r(1200, 0, 0, 1), 'draw'));
  });
  it('la resolución del admin debe coincidir con el Δ aplicado y es obligatoria', async () => {
    await disputed();
    // Δ de tablas pero resolución "gana alice" / "gana bob" / sin resolución / valor raro
    await assertFails(adminBatch({ alice: 0, bob: 0 }, r(1200, 0, 0, 1), r(1200, 0, 0, 1), 'alice'));
    await assertFails(adminBatch({ alice: 0, bob: 0 }, r(1200, 0, 0, 1), r(1200, 0, 0, 1), 'bob'));
    await assertFails(adminBatch({ alice: 0, bob: 0 }, r(1200, 0, 0, 1), r(1200, 0, 0, 1)));
    await assertFails(adminBatch({ alice: 0, bob: 0 }, r(1200, 0, 0, 1), r(1200, 0, 0, 1), 'nadie'));
    // victoria de bob con su resolución
    await assertSucceeds(adminBatch({ alice: -20, bob: 20 }, r(1180, 0, 1, 0), r(1220, 1, 0, 0), 'bob'));
  });
  it('un jugador no puede poner la resolución', async () => {
    await disputed();
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { resolution: 'alice' }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { status: 'applied', eloDelta: { alice: 20, bob: -20 }, resolution: 'alice' }));
  });
  it('el admin también debe dar un Δ exacto y contadores coherentes', async () => {
    await disputed();
    await assertFails(adminBatch({ alice: 25, bob: -25 }, r(1225, 1, 0, 0), r(1175, 0, 1, 0), 'alice'));
    await assertFails(adminBatch({ alice: 0, bob: 0 }, r(1200, 1, 0, 0), r(1200, 0, 1, 0), 'draw'));
    await assertFails(adminBatch({ alice: 20, bob: -20 }, r(1220, 0, 0, 1), r(1180, 0, 1, 0), 'alice'));
  });
  it('el admin no puede aplicar sin actualizar a los dos usuarios', async () => {
    await disputed();
    await assertFails(adminBatch({ alice: 20, bob: -20 }, null, null, 'alice'));
    await assertFails(adminBatch({ alice: 20, bob: -20 }, r(1220, 1, 0, 0), null, 'alice'));
  });
  it('el admin resuelve una disputa aplicando ratings', async () => {
    await seed(async (d) =>
      setDoc(doc(d, 'matches/m1'), matchDoc({ status: 'disputed', reports: { alice: winAlice, bob: winBob }, finishedAt: Timestamp.now() })),
    );
    const d = db('root');
    const b = writeBatch(d);
    b.update(doc(d, 'matches/m1'), { status: 'applied', eloDelta: { alice: 20, bob: -20 }, resolution: 'alice' });
    b.update(doc(d, 'users/alice'), { 'ratings.chess': { elo: 1220, games: 1, wins: 1, losses: 0, draws: 0 }, lastMatchId: 'm1' });
    b.update(doc(d, 'users/bob'), { 'ratings.chess': { elo: 1180, games: 1, wins: 0, losses: 1, draws: 0 }, lastMatchId: 'm1' });
    await assertSucceeds(b.commit());
  });
  it('un jugador no puede resolver una disputa', async () => {
    await seed(async (d) =>
      setDoc(doc(d, 'matches/m1'), matchDoc({ status: 'disputed', reports: { alice: winAlice, bob: winBob }, finishedAt: Timestamp.now() })),
    );
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { status: 'applied', eloDelta: { alice: 20, bob: -20 } }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1'), { status: 'annulled' }));
  });
  it('el admin anula partidas activas, en disputa o terminadas sin aplicar; no las aplicadas', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'matches/a'), matchDoc());
      await setDoc(doc(d, 'matches/b'), matchDoc({ status: 'disputed' }));
      await setDoc(doc(d, 'matches/c'), matchDoc({ status: 'applied', eloDelta: { alice: 1, bob: -1 } }));
      await setDoc(doc(d, 'matches/f'), matchDoc({ status: 'finished', reports: { alice: winAlice, bob: winAlice }, finishedAt: Timestamp.now() }));
    });
    await assertSucceeds(updateDoc(doc(db('root'), 'matches/a'), { status: 'annulled' }));
    await assertSucceeds(updateDoc(doc(db('root'), 'matches/b'), { status: 'annulled' }));
    await assertFails(updateDoc(doc(db('root'), 'matches/c'), { status: 'annulled' }));
    await assertFails(updateDoc(doc(db('alice'), 'matches/f'), { status: 'annulled' }));
    await assertSucceeds(updateDoc(doc(db('root'), 'matches/f'), { status: 'annulled', finishedAt: serverTimestamp() }));
  });
  it('el admin no puede tocar ratings sin una disputa resuelta', async () => {
    await assertFails(
      updateDoc(doc(db('root'), 'users/alice'), { 'ratings.chess': { elo: 2000, games: 1, wins: 1, losses: 0, draws: 0 } }),
    );
  });
});

describe('matches/{id}/messages', () => {
  beforeEach(async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'matches/m1'), matchDoc());
      await setDoc(doc(d, 'matches/m2'), matchDoc({ status: 'finished' }));
    });
  });
  const msg = (from: string, seq = 0) => ({ seq, from, data: { t: 'move', san: 'e4' }, at: serverTimestamp() });

  it('un jugador envía un mensaje propio en una partida activa', async () => {
    await assertSucceeds(setDoc(doc(db('alice'), 'matches/m1/messages/000000'), msg('alice')));
    await assertSucceeds(setDoc(doc(db('bob'), 'matches/m1/messages/000001'), msg('bob', 1)));
  });
  it('no puede firmar como el rival ni un tercero escribir', async () => {
    await assertFails(setDoc(doc(db('alice'), 'matches/m1/messages/000000'), msg('bob')));
    await assertFails(setDoc(doc(db('carol'), 'matches/m1/messages/000000'), msg('carol')));
  });
  it('seq debe coincidir con el id', async () => {
    await assertFails(setDoc(doc(db('alice'), 'matches/m1/messages/000001'), msg('alice', 0)));
    await assertFails(setDoc(doc(db('alice'), 'matches/m1/messages/1'), msg('alice', 1)));
  });
  it('no se escribe en una partida terminada', async () => {
    await assertFails(setDoc(doc(db('alice'), 'matches/m2/messages/000000'), msg('alice')));
  });
  it('solo los jugadores leen, y nunca se actualiza ni borra', async () => {
    await seed(async (d) => setDoc(doc(d, 'matches/m1/messages/000000'), { seq: 0, from: 'alice', data: null, at: Timestamp.now() }));
    await assertSucceeds(getDocs(collection(db('bob'), 'matches/m1/messages')));
    await assertFails(getDocs(collection(db('carol'), 'matches/m1/messages')));
    await assertFails(getDoc(doc(db('eve'), 'matches/m1/messages/000000')));
    await assertFails(updateDoc(doc(db('alice'), 'matches/m1/messages/000000'), { data: 1 }));
    await assertFails(deleteDoc(doc(db('alice'), 'matches/m1/messages/000000')));
  });
});
