import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { createFirebase, type FirebaseHandles } from '../../../src/core/firebase';

const PROJECT_ID = 'casadelaossa-multiplayer';

let envPromise: Promise<RulesTestEnvironment> | null = null;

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
  const sub = `sub-${email.toLowerCase()}`;
  await signInWithCredential(
    fb.auth,
    GoogleAuthProvider.credential(JSON.stringify({ sub, email, email_verified: true })),
  );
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

/** Vacía Firestore y Realtime Database (la lista blanca incluida). */
export async function resetEmulators(): Promise<void> {
  const env = await getEnv();
  await env.clearFirestore();
  await env.clearDatabase();
}

/** Libera el entorno de pruebas al terminar. */
export async function cleanupEmulators(): Promise<void> {
  if (!envPromise) return;
  const env = await envPromise;
  envPromise = null;
  await env.cleanup();
}
