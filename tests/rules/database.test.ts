import databaseRules from '../../database.rules.json?raw';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { get, ref, remove, serverTimestamp, set, update, type Database } from 'firebase/database';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;

function rtdb(uid: string | null): Database {
  const ctx = uid === null ? env.unauthenticatedContext() : env.authenticatedContext(uid, { email: `${uid}@test.com`, email_verified: true });
  return ctx.database() as unknown as Database;
}

const status = (state = 'online') => ({ state, lastChanged: serverTimestamp(), connections: { abc: true } });

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'casadelaossa-multiplayer',
    database: {
      host: '127.0.0.1',
      port: 9000,
      rules: databaseRules,
    },
  });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearDatabase();
});

describe('Realtime Database: status', () => {
  it('cada usuario escribe su propio status', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), 'status/alice'), status()));
    await assertSucceeds(set(ref(rtdb('alice'), 'status/alice/connections/tab2'), true));
    await assertSucceeds(remove(ref(rtdb('alice'), 'status/alice/connections/abc')));
    await assertSucceeds(update(ref(rtdb('alice'), 'status/alice'), { state: 'playing', lastChanged: serverTimestamp() }));
  });
  it('no puede escribir status/otroUid', async () => {
    await assertFails(set(ref(rtdb('alice'), 'status/bob'), status()));
    await assertFails(set(ref(rtdb('alice'), 'status/bob/connections/x'), true));
  });
  it('sin sesión no se lee ni se escribe', async () => {
    await assertFails(get(ref(rtdb(null), 'status')));
    await assertFails(set(ref(rtdb(null), 'status/alice'), status()));
  });
  it('cualquier autenticado lee el status de todos', async () => {
    await assertSucceeds(get(ref(rtdb('bob'), 'status')));
    await assertSucceeds(get(ref(rtdb('bob'), 'status/alice')));
  });
  it('valida la forma del status', async () => {
    await assertFails(set(ref(rtdb('alice'), 'status/alice'), status('away')));
    await assertFails(set(ref(rtdb('alice'), 'status/alice'), { ...status(), extra: 1 }));
    await assertFails(set(ref(rtdb('alice'), 'status/alice/connections/x'), 'yes'));
    await assertFails(set(ref(rtdb('alice'), 'status/alice'), { ...status(), lastChanged: 'ayer' }));
  });
  it('un correo sin verificar no lee ni escribe', async () => {
    const unverified = env
      .authenticatedContext('alice', { email: 'alice@test.com', email_verified: false })
      .database() as unknown as Database;
    await assertFails(get(ref(unverified, 'status')));
    await assertFails(set(ref(unverified, 'status/alice'), status()));
  });
  it('rechaza ids de conexión demasiado largos', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), `status/alice/connections/${'a'.repeat(39)}`), true));
    await assertFails(set(ref(rtdb('alice'), `status/alice/connections/${'a'.repeat(40)}`), true));
  });
  it('lastChanged no puede estar en el futuro', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), 'status/alice/lastChanged'), Date.now() - 1000));
    await assertFails(set(ref(rtdb('alice'), 'status/alice/lastChanged'), Date.now() + 3_600_000));
  });
  it('todo lo demás está denegado', async () => {
    await assertFails(get(ref(rtdb('alice'), '/')));
    await assertFails(get(ref(rtdb('alice'), 'signal/m1')));
    await assertFails(set(ref(rtdb('alice'), 'signal/m1'), { a: 1 }));
    await assertFails(set(ref(rtdb('alice'), 'otra'), 1));
  });
});
