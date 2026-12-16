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

function rtdb(uid: string | null, email = `${uid}@test.com`): Database {
  const ctx = uid === null ? env.unauthenticatedContext() : env.authenticatedContext(uid, { email, email_verified: true });
  return ctx.database() as unknown as Database;
}

/** Clave del espejo: correo en minúsculas con '.' → ','. */
const key = (email: string) => email.toLowerCase().replaceAll('.', ',');

/** Espejo de la lista blanca en RTDB, saltándose las reglas. */
async function seedMirror(emails: string[], admins: string[] = []): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database() as unknown as Database;
    await set(ref(db, 'allowlist'), Object.fromEntries(emails.map((e) => [key(e), true])));
    await set(ref(db, 'admins'), admins.length ? Object.fromEntries(admins.map((e) => [key(e), true])) : null);
  });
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
  await seedMirror(['alice@test.com', 'bob@test.com', 'root@test.com'], ['root@test.com']);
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
  it('un correo fuera de la lista blanca no lee ni escribe status', async () => {
    await assertFails(get(ref(rtdb('mallory'), 'status')));
    await assertFails(set(ref(rtdb('mallory'), 'status/mallory'), status()));
    await assertFails(set(ref(rtdb('mallory'), 'status/mallory/connections/x'), true));
  });
  it('al quitarlo del espejo pierde el acceso', async () => {
    await assertSucceeds(get(ref(rtdb('bob'), 'status')));
    await seedMirror(['alice@test.com', 'root@test.com'], ['root@test.com']);
    await assertFails(get(ref(rtdb('bob'), 'status')));
    await assertFails(set(ref(rtdb('bob'), 'status/bob'), status()));
  });
  it('replace cambia TODOS los puntos del correo y se compara en minúsculas', async () => {
    await seedMirror(['ana.maria.lopez@mail.example.com'], []);
    const ana = rtdb('ana', 'Ana.Maria.Lopez@Mail.Example.com');
    await assertSucceeds(get(ref(ana, 'status')));
    await assertSucceeds(set(ref(ana, 'status/ana'), status()));
    // (Si solo cambiase el primer punto, la clave tendría '.' y la regla fallaría.)
    // Con el espejo sin su clave, deja de entrar.
    await seedMirror(['otra@test.com'], []);
    await assertFails(get(ref(ana, 'status')));
  });
  it('cualquier miembro lee el status de todos', async () => {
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

describe('Realtime Database: rtc', () => {
  it('cada usuario escribe bajo su propio uid', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k1'), { d: '{}' }));
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/offer'), 'sdp'));
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/answer'), 'sdp'));
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/ice/k'), 'x'));
    await assertSucceeds(remove(ref(rtdb('alice'), 'rtc/m1/alice')));
  });
  it('no escribe bajo el uid del rival', async () => {
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/bob/relay/k1'), { d: '{}' }));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/bob/offer'), 'x'));
  });
  it('fuera de la lista blanca no lee ni escribe', async () => {
    await assertFails(set(ref(rtdb('mallory'), 'rtc/m1/mallory/relay/k1'), { d: '{}' }));
    await assertFails(get(ref(rtdb('mallory'), 'rtc/m1/alice')));
    await assertFails(get(ref(rtdb(null), 'rtc/m1/alice')));
  });
  it('un miembro lee el nodo del rival', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k1'), { d: '{}' }));
    await assertSucceeds(get(ref(rtdb('bob'), 'rtc/m1/alice')));
  });
  it('valida tamaños y forma', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k1'), { d: 'a'.repeat(4000) }));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k2'), { d: 'a'.repeat(4001) }));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k3'), { d: 1 }));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/otro'), 'x'));
    await assertSucceeds(set(ref(rtdb('alice'), 'rtc/m1/alice/offer'), 'a'.repeat(20000)));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/offer'), 'a'.repeat(20001)));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/ice/k'), 'a'.repeat(2001)));
  });
  it('rechaza hojas y formas incompletas que se saltan los límites', async () => {
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice'), 'x'.repeat(1000)));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/relay'), 'x'));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/ice'), 'x'));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k'), { d: 'x', z: 1 }));
    await assertFails(set(ref(rtdb('alice'), 'rtc/m1/alice/relay/k'), { z: 1 }));
  });
  it('borra relay e ice (onDisconnect, poda agrupada) sin tocar offer ni answer', async () => {
    const db = rtdb('alice');
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/offer'), 'sdp'));
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/answer'), 'sdp'));
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/relay/k1'), { d: '1' }));
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/relay/k2'), { d: '2' }));
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/relay/k3'), { d: '3' }));
    await assertSucceeds(set(ref(db, 'rtc/m1/alice/ice/k'), 'x'));
    // Poda: un solo update con nulls, dejando entradas y vaciando el relé.
    await assertSucceeds(update(ref(db, 'rtc/m1/alice/relay'), { k1: null, k2: null }));
    await assertSucceeds(update(ref(db, 'rtc/m1/alice/relay'), { k3: null }));
    await assertSucceeds(remove(ref(db, 'rtc/m1/alice/relay')));
    await assertSucceeds(remove(ref(db, 'rtc/m1/alice/ice')));
    await assertSucceeds(get(ref(db, 'rtc/m1/alice/offer')));
    await assertFails(update(ref(rtdb('bob'), 'rtc/m1/alice/relay'), { k1: null }));
  });
  it('limita la longitud del id de partida', async () => {
    await assertSucceeds(set(ref(rtdb('alice'), `rtc/${'m'.repeat(40)}/alice/offer`), 'x'));
    await assertFails(set(ref(rtdb('alice'), `rtc/${'m'.repeat(41)}/alice/offer`), 'x'));
  });
});

describe('Realtime Database: espejo de la lista blanca', () => {
  it('los miembros leen allowlist y admins; los de fuera no', async () => {
    await assertSucceeds(get(ref(rtdb('bob'), 'allowlist')));
    await assertSucceeds(get(ref(rtdb('bob'), 'admins')));
    await assertFails(get(ref(rtdb('mallory'), 'allowlist')));
    await assertFails(get(ref(rtdb('mallory'), 'admins')));
    await assertFails(get(ref(rtdb(null), 'allowlist')));
  });
  it('solo un admin del espejo escribe allowlist y admins (nodos enteros)', async () => {
    const list = { [key('alice@test.com')]: true, [key('root@test.com')]: true, [key('nuevo@test.com')]: true };
    await assertFails(set(ref(rtdb('bob'), 'allowlist'), list));
    await assertFails(set(ref(rtdb('bob'), `admins/${key('bob@test.com')}`), true));
    await assertFails(set(ref(rtdb('mallory'), `allowlist/${key('mallory@test.com')}`), true));
    await assertSucceeds(set(ref(rtdb('root'), 'allowlist'), list));
    await assertSucceeds(set(ref(rtdb('root'), 'admins'), { [key('root@test.com')]: true, [key('alice@test.com')]: true }));
    // Ya es admin: alice puede escribir.
    await assertSucceeds(set(ref(rtdb('alice'), `allowlist/${key('otra@test.com')}`), true));
  });
  it('valida que los valores sean true', async () => {
    await assertFails(set(ref(rtdb('root'), `allowlist/${key('x@test.com')}`), 'si'));
    await assertFails(set(ref(rtdb('root'), `admins/${key('x@test.com')}`), false));
  });
  it('un admin con el correo sin verificar no escribe', async () => {
    const unverified = env
      .authenticatedContext('root', { email: 'root@test.com', email_verified: false })
      .database() as unknown as Database;
    await assertFails(set(ref(unverified, `allowlist/${key('x@test.com')}`), true));
  });
});
