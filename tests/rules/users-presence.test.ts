import { doc, getDoc } from 'firebase/firestore';
import { get, goOffline, goOnline, ref } from 'firebase/database';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureUserDoc, saveAvatar, watchUsers } from '../../src/core/users';
import { setPlaying, startPresence, watchPresence } from '../../src/core/presence';
import type { Avatar } from '../../src/core/types';
import {
  cleanupEmulators,
  resetEmulators,
  seedAllowlist,
  signInTestUser,
  teardownApps,
  track,
  until,
} from './helpers/emulator-users';

const avatar: Avatar = { skin: 1, hair: 2, hairColor: '#112233', shirt: '#ff0000', shorts: '#0000ff', number: 7, shoes: 3 };

beforeEach(async () => {
  await resetEmulators();
  await seedAllowlist(['alice@test.com', 'bob@test.com']);
});
afterEach(teardownApps);
afterAll(cleanupEmulators);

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

  it('ensureUserDoc concurrente desde dos pestañas crea un solo doc', async () => {
    const tabA = await signInTestUser('c1', 'alice@test.com');
    const tabB = await signInTestUser('c2', 'alice@test.com');
    const uid = tabA.auth.currentUser!.uid;
    const user = { uid, displayName: 'Alice', photoURL: null };
    const [a, b] = await Promise.all([ensureUserDoc(user, tabA), ensureUserDoc(user, tabB)]);
    expect(a.createdAt).toBeTruthy();
    expect(a.createdAt.isEqual(b.createdAt)).toBe(true);
    expect({ ...a, createdAt: 0 }).toEqual({ ...b, createdAt: 0 });
    const stored = (await getDoc(doc(tabA.db, 'users', uid))).data()!;
    expect(stored.createdAt.isEqual(a.createdAt)).toBe(true);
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

const connCount = async (fb: Awaited<ReturnType<typeof signInTestUser>>, uid: string) => {
  const snap = await get(ref(fb.rtdb, `status/${uid}/connections`));
  return snap.exists() ? Object.keys(snap.val()).length : 0;
};

describe('presencia', () => {
  it('dos pestañas: cerrar una mantiene online; cerrar ambas -> offline', async () => {
    const tab1 = await signInTestUser('p1', 'alice@test.com');
    const tab2 = await signInTestUser('p2', 'alice@test.com');
    const watcher = await signInTestUser('p3', 'bob@test.com');
    const uid = tab1.auth.currentUser!.uid;
    expect(tab2.auth.currentUser!.uid).toBe(uid);

    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    const stop1 = track(startPresence(uid, tab1));
    const stop2 = track(startPresence(uid, tab2));
    await until(() => connCount(watcher, uid), (n) => n === 2);
    await until(() => map[uid], (v) => v === 'online');

    stop1();
    await until(() => connCount(watcher, uid), (n) => n === 1);
    await until(() => map, (m) => m[uid] === 'online');

    stop2();
    await until(() => map[uid], (v) => v === 'offline');
    unwatch();
  });

  it('caída de una pestaña (onDisconnect) deja la otra online; al reconectar se re-añade', async () => {
    const tab1 = await signInTestUser('d1', 'alice@test.com');
    const tab2 = await signInTestUser('d2', 'alice@test.com');
    const watcher = await signInTestUser('d3', 'bob@test.com');
    const uid = tab1.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    track(startPresence(uid, tab1));
    const stop2 = track(startPresence(uid, tab2));
    await until(() => connCount(watcher, uid), (n) => n === 2);
    await until(() => map[uid], (v) => v === 'online');

    goOffline(tab1.rtdb); // simula cerrar la pestaña: dispara onDisconnect
    await until(() => connCount(watcher, uid), (n) => n === 1);
    expect(map[uid]).toBe('online');

    goOnline(tab1.rtdb); // reconexión: la pestaña vuelve a añadir su conexión
    await until(() => connCount(watcher, uid), (n) => n === 2);
    await until(() => map[uid], (v) => v === 'online');

    stop2();
    await until(() => connCount(watcher, uid), (n) => n === 1);
    expect(map[uid]).toBe('online');
    unwatch();
  });

  it('una sola pestaña: tras goOffline/goOnline vuelve a verse online', async () => {
    const tab = await signInTestUser('r1', 'alice@test.com');
    const watcher = await signInTestUser('r2', 'bob@test.com');
    const uid = tab.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    track(startPresence(uid, tab));
    await until(() => map[uid], (v) => v === 'online');

    // Esperar a que el estado inicial esté escrito del todo antes de cortar.
    await until(async () => (await get(ref(watcher.rtdb, `status/${uid}/state`))).val(), (v) => v === 'online');
    goOffline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'offline');
    goOnline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'online');
    expect(await connCount(watcher, uid)).toBe(1);
    unwatch();
  });

  it('jugando: tras un corte de red (goOffline/goOnline) vuelve a verse playing, no online', async () => {
    const tab = await signInTestUser('play1', 'alice@test.com');
    const watcher = await signInTestUser('play2', 'bob@test.com');
    const uid = tab.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    track(startPresence(uid, tab));
    await until(() => map[uid], (v) => v === 'online');
    await setPlaying(uid, true, tab);
    await until(async () => (await get(ref(watcher.rtdb, `status/${uid}/state`))).val(), (v) => v === 'playing');
    goOffline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'offline');
    goOnline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'playing');
    // Al terminar la partida se vuelve a online, y otro corte ya no la recupera como playing.
    await setPlaying(uid, false, tab);
    await until(() => map[uid], (v) => v === 'online');
    goOffline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'offline');
    goOnline(tab.rtdb);
    await until(() => map[uid], (v) => v === 'online');
    unwatch();
  });

  it('el unsubscribe de watchPresence deja de llamar al callback', async () => {
    const tab = await signInTestUser('w1', 'alice@test.com');
    const watcher = await signInTestUser('w2', 'bob@test.com');
    const observer = await signInTestUser('w3', 'bob@test.com');
    const uid = tab.auth.currentUser!.uid;
    let calls = 0;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => { calls++; map = m; }, watcher);
    const stop = track(startPresence(uid, tab));
    await until(() => map[uid], (v) => v === 'online');
    unwatch();
    const before = calls;
    // Un segundo observador confirma que el cambio sí ocurrió.
    let other: Record<string, string> = {};
    const unwatch2 = watchPresence((m) => (other = m), observer);
    await until(() => other[uid], (v) => v === 'online');
    stop();
    await until(() => other[uid], (v) => v === 'offline');
    expect(calls).toBe(before);
    unwatch2();
  });

  it('setPlaying alterna playing/online', async () => {
    const tab = await signInTestUser('s1', 'alice@test.com');
    const watcher = await signInTestUser('s2', 'bob@test.com');
    const uid = tab.auth.currentUser!.uid;
    let map: Record<string, string> = {};
    const unwatch = watchPresence((m) => (map = m), watcher);
    track(startPresence(uid, tab));
    await until(() => map[uid], (v) => v === 'online');
    await setPlaying(uid, true, tab);
    await until(() => map[uid], (v) => v === 'playing');
    await setPlaying(uid, false, tab);
    await until(() => map[uid], (v) => v === 'online');
    unwatch();
  });
});
