import { Timestamp, collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FirebaseHandles } from '../../src/core/firebase';
import { MENU_PHOTO_MAX, MENU_PHOTO_PREFIX, clearMenuPhoto, saveMenuPhoto } from '../../src/core/menu-photo';
import { watchRecentMatches } from '../../src/core/matches';
import { cleanupEmulators, resetEmulators, seedAllowlist, seedDoc, signInTestUser, teardownApps, until } from './helpers/emulator-users';

let seq = 0;
let admin: FirebaseHandles, member: FirebaseHandles, outsider: FirebaseHandles;

beforeEach(async () => {
  await resetEmulators();
  await seedAllowlist(['admin@test.com', 'alice@test.com'], ['admin@test.com']);
  admin = await signInTestUser(`mp-${seq++}`, 'admin@test.com');
  member = await signInTestUser(`mp-${seq++}`, 'alice@test.com');
  outsider = await signInTestUser(`mp-${seq++}`, 'eve@test.com');
});
afterEach(teardownApps);
afterAll(cleanupEmulators);

const ref = (fb: FirebaseHandles) => doc(fb.db, 'config', 'menuPhoto');
const photo = (len: number, prefix = MENU_PHOTO_PREFIX) => prefix + 'A'.repeat(len - prefix.length);
const write = (fb: FirebaseHandles, data: Record<string, unknown>) => setDoc(ref(fb), data);

describe('reglas de config/menuPhoto', () => {
  it('un miembro puede leer; un ajeno no', async () => {
    await seedDoc('config/menuPhoto', { data: photo(100), updatedAt: Timestamp.now() });
    expect((await getDoc(ref(member))).exists()).toBe(true);
    await expect(getDoc(ref(outsider))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('el admin crea con prefijo válido y serverTimestamp', async () => {
    await saveMenuPhoto(photo(200), admin);
    expect((await getDoc(ref(member))).data()?.data).toBe(photo(200));
  });

  it('un miembro no admin no puede escribir', async () => {
    await expect(saveMenuPhoto(photo(200), member)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('admin con una clave de más: denegado', async () => {
    await expect(write(admin, { data: photo(200), updatedAt: serverTimestamp(), extra: 1 })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('admin con prefijo png: denegado', async () => {
    await expect(saveMenuPhoto(photo(200, 'data:image/png;base64,'), admin)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('admin con 700 001 caracteres: denegado; con 700 000: OK', async () => {
    expect(MENU_PHOTO_MAX).toBe(700_000);
    await expect(saveMenuPhoto(photo(700_001), admin)).rejects.toMatchObject({ code: 'permission-denied' });
    await saveMenuPhoto(photo(700_000), admin);
  });

  it('admin con updatedAt del cliente: denegado', async () => {
    await expect(write(admin, { data: photo(200), updatedAt: Timestamp.now() })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('el admin borra; un miembro no', async () => {
    await seedDoc('config/menuPhoto', { data: photo(100), updatedAt: Timestamp.now() });
    await expect(clearMenuPhoto(member)).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(ref(admin))).exists()).toBe(true);
    await clearMenuPhoto(admin);
    expect((await getDoc(ref(admin))).exists()).toBe(false);
  });
});

describe('partidas recientes', () => {
  it('un miembro puede consultar matches con finishedAt >=', async () => {
    const q = query(collection(member.db, 'matches'), where('finishedAt', '>=', Timestamp.fromMillis(0)));
    expect((await getDocs(q)).size).toBe(0);
  });

  it('watchRecentMatches deja solo las applied, la más nueva primero', async () => {
    const base = { game: 'chess', players: ['a', 'b'], reports: {} };
    await seedDoc('matches/vieja', { ...base, status: 'applied', finishedAt: Timestamp.fromMillis(2_000_000) });
    await seedDoc('matches/nueva', { ...base, status: 'applied', finishedAt: Timestamp.fromMillis(3_000_000) });
    await seedDoc('matches/anulada', { ...base, status: 'annulled', finishedAt: Timestamp.fromMillis(2_500_000) });
    await seedDoc('matches/antigua', { ...base, status: 'applied', finishedAt: Timestamp.fromMillis(500_000) });
    let got: string[] = [];
    const stop = watchRecentMatches(1_000_000, (l) => (got = l.map((m) => m.id)), member);
    await until(() => got, (v) => v.length === 2);
    expect(got).toEqual(['nueva', 'vieja']);
    stop();
  });
});
