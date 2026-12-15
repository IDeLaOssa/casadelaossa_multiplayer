import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { get, goOffline, ref } from 'firebase/database';
import { deleteApp } from 'firebase/app';
import { doc, setDoc } from 'firebase/firestore';
import { createFirebase, type FirebaseHandles } from '../../../src/core/firebase';

const PROJECT_ID = 'casadelaossa-multiplayer';

let envPromise: Promise<RulesTestEnvironment> | null = null;
let scope = 0; // cada resetEmulators() abre un ámbito nuevo: mismos correos, uids nuevos
const apps: FirebaseHandles[] = [];
const cleanups: Array<() => void> = [];

/** Registra algo (p. ej. la función que devuelve startPresence) para pararlo en teardownApps. */
export function track<T extends () => void>(stop: T): T {
  cleanups.push(stop);
  return stop;
}

/** Espera (con sondeo) a que `read()` cumpla `ok`; falla con el último valor si se agota el tiempo. */
export async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error('timeout; último valor: ' + JSON.stringify(v));
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Para la presencia registrada, desconecta y borra las apps creadas con signInTestUser. */
export async function teardownApps(): Promise<void> {
  for (const stop of cleanups.splice(0)) {
    try { stop(); } catch { /* ya parado */ }
  }
  for (const fb of apps.splice(0)) {
    try { goOffline(fb.rtdb); } catch { /* ya offline */ }
    await deleteApp(fb.app).catch(() => {});
  }
}

/** Entorno de pruebas (sin reglas propias: usa las que cargó el emulador). */
function getEnv(): Promise<RulesTestEnvironment> {
  envPromise ??= initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: '127.0.0.1', port: 8080 },
    database: { host: '127.0.0.1', port: 9000 },
  });
  return envPromise;
}

/**
 * Crea una app de Firebase con ese nombre (una "pestaña") y entra con un
 * usuario de Google falso con correo verificado. El emulador de Auth acepta
 * id tokens JSON sin firmar. Mismo correo => mismo uid (mismo `sub`).
 */
export async function signInTestUser(name: string, email: string): Promise<FirebaseHandles> {
  const fb = createFirebase(name);
  if (!apps.includes(fb)) apps.push(fb);
  const sub = `sub-${scope}-${email.toLowerCase()}`;
  await signInWithCredential(
    fb.auth,
    GoogleAuthProvider.credential(JSON.stringify({ sub, email, email_verified: true })),
  );
  // Fuerza la conexión autenticada de Realtime Database antes de devolver la app.
  await get(ref(fb.rtdb, 'status')).catch(() => {});
  return fb;
}

/** Escribe config/allowlist saltándose las reglas. */
export async function seedAllowlist(emails: string[], admins: string[] = []): Promise<void> {
  const env = await getEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'config', 'allowlist'), {
      emails: emails.map((e) => e.toLowerCase()),
      admins: admins.map((e) => e.toLowerCase()),
    });
  });
}

/** Escribe un documento saltándose las reglas (para preparar estados imposibles de crear desde el cliente). */
export async function seedDoc(path: string, data: Record<string, unknown>): Promise<void> {
  const env = await getEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });
}

/** Vacía Firestore y Realtime Database (la lista blanca incluida). */
export async function resetEmulators(): Promise<void> {
  scope++;
  const env = await getEnv();
  await env.clearFirestore();
  await env.clearDatabase();
  // Borra también las cuentas del emulador de Auth: cada test empieza con uids nuevos.
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
}

/** Libera el entorno de pruebas al terminar. */
export async function cleanupEmulators(): Promise<void> {
  await teardownApps();
  if (!envPromise) return;
  const env = await envPromise;
  envPromise = null;
  await env.cleanup();
}
