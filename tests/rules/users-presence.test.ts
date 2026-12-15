import { doc, getDoc } from 'firebase/firestore';
import { goOffline, goOnline } from 'firebase/database';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureUserDoc, saveAvatar, watchUsers } from '../../src/core/users';
import { setPlaying, startPresence, watchPresence } from '../../src/core/presence';
import type { Avatar } from '../../src/core/types';
import { cleanupEmulators, resetEmulators, seedAllowlist, signInTestUser } from './helpers/emulator-users';

const avatar: Avatar = { skin: 1, hair: 2, hairColor: '#112233', shirt: '#ff0000', shorts: '#0000ff', number: 7, shoes: 3 };

beforeEach(async () => {
  await resetEmulators();
  await seedAllowlist(['alice@test.com', 'bob@test.com']);
});
afterAll(cleanupEmulators);

async function until<T>(read: () => T, ok: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = read();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error('timeout; último valor: ' + JSON.stringify(v));
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('usuarios', () => {
  it('ensureUserDoc dos veces no duplica ni resetea', async () => {
    const fb = await signInTestUser('u1', 'alice@test.com');
    const u = fb.auth.currentUser!;
    const a = await ensureUserDoc({ uid: u.uid, displayName: 'Alice', photoURL: null }, fb);
    expect(a.avatar).toBeNull();
    await saveAvatar(u.uid, avatar, fb);
    const b = await ensureUserDoc({ uid: u.uid, displayName: 'Otro', photoURL: null }, fb);
    expect(b.avatar).toEqual(avatar);
    expect(b.name).toBe('Alice');
    expect(b.createdAt.isEqual(a.createdAt)).toBe(true);
  });

  it('saveAvatar dos veces: la segunda lanza avatar-locked', async () => {
    const fb = await signInTestUser('u2', 'alice@test.com');
    const uid = fb.auth.currentUser!.uid;
    await ensureUserDoc({ uid, displayName: 'Alice', photoURL: null }, fb);
    await saveAvatar(uid, avatar, fb);
    await expect(saveAvatar(uid, { ...avatar, number: 9 }, fb)).rejects.toThrow('avatar-locked');
    const snap = await getDoc(doc(fb.db, 'users', uid));
    expect(snap.data()!.avatar.number).toBe(7);
  });

  it('watchUsers entrega los usuarios', async () => {
    const fa = await signInTestUser('u3', 'alice@test.com');
    const fbb = await signInTestUser('u4', 'bob@test.com');
    await ensureUserDoc({ uid: fa.auth.currentUser!.uid, displayName: 'Alice', photoURL: null }, fa);
    await ensureUserDoc({ uid: fbb.auth.currentUser!.uid, displayName: 'Bob', photoURL: null }, fbb);
    let latest: string[] = [];
    const unsub = watchUsers((us) => (latest = us.map((u) => u.name).sort()), fa);
    await until(() => latest, (v) => v.length === 2);
    expect(latest).toEqual(['Alice', 'Bob']);
    unsub();
  });
});

describe('presencia', () => {
  it('dos pestañas: cerrar una mantiene online; cerrar ambas -> offline', async () => {
    const tab1 = await signInTestUser('p1', 'alice@test.com');
    const tab2 = await signInTestUser('p2', 'alice@test.com');
    const watcher = await signInTestUser('p3', 'bob@test.com');
    const uid = tab1.auth.currentUser!.uid;
    expect(tab2.auth.currentUser!.uid).toBe(uid);

    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    const stop1 = startPresence(uid, tab1);
    const stop2 = startPresence(uid, tab2);
    await until(() => map[uid], (v) => v === 'online');

    stop1();
    await new Promise((r) => setTimeout(r, 500));
    expect(map[uid]).toBe('online');

    stop2();
    await until(() => map[uid], (v) => v === 'offline');
    unwatch();
  });

  it('caída de conexión de una pestaña (onDisconnect) deja la otra online', async () => {
    const tab1 = await signInTestUser('d1', 'alice@test.com');
    const tab2 = await signInTestUser('d2', 'alice@test.com');
    const watcher = await signInTestUser('d3', 'bob@test.com');
    const uid = tab1.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    startPresence(uid, tab1);
    const stop2 = startPresence(uid, tab2);
    await until(() => map[uid], (v) => v === 'online');
    goOffline(tab1.rtdb); // simula cerrar la pestaña: dispara onDisconnect
    await new Promise((r) => setTimeout(r, 800));
    expect(map[uid]).toBe('online');
    stop2();
    await until(() => map[uid], (v) => v === 'offline');
    goOnline(tab1.rtdb);
    unwatch();
  });

  it('setPlaying alterna playing/online', async () => {
    const tab = await signInTestUser('s1', 'alice@test.com');
    const watcher = await signInTestUser('s2', 'bob@test.com');
    const uid = tab.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    const stop = startPresence(uid, tab);
    await until(() => map[uid], (v) => v === 'online');
    await setPlaying(uid, true, tab);
    await until(() => map[uid], (v) => v === 'playing');
    await setPlaying(uid, false, tab);
    await until(() => map[uid], (v) => v === 'online');
    stop();
    unwatch();
  });
});
