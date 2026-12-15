import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getDefaultFirebase, type FirebaseHandles } from './firebase';

export type Allowlist = { emails: string[]; admins: string[] };
export type Access = 'allowed' | 'admin' | 'denied';
export type SessionState =
  | { status: 'signed-out' }
  | { status: 'denied'; email: string }
  | { status: 'ready'; uid: string; isAdmin: boolean; name: string; photoURL: string | null }
  | { status: 'error'; message: string };

const norm = (s: string): string => s.trim().toLowerCase();

export function checkAccess(email: string | null, allowlist: Allowlist | null): Access {
  if (!email || !allowlist) return 'denied';
  const e = norm(email);
  if (!allowlist.emails?.some((a) => norm(a) === e)) return 'denied';
  return allowlist.admins?.some((a) => norm(a) === e) ? 'admin' : 'allowed';
}

/** Nombre y foto a mostrar: displayName o, si falta, la parte local del correo. */
export function profileOf(user: { displayName: string | null; email: string | null; photoURL: string | null }): {
  name: string;
  photoURL: string | null;
} {
  const name = user.displayName?.trim() || user.email?.split('@')[0]?.trim() || 'Jugador';
  return { name, photoURL: user.photoURL ?? null };
}

export async function signInWithGoogle(fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  await signInWithPopup(fb.auth, provider);
}

export async function signOutUser(fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await signOut(fb.auth);
}

export function watchSession(
  cb: (s: SessionState) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  let seq = 0;
  let disposed = false;
  let suppressSignedOut = false; // el cierre de sesión provocado por nosotros no se emite
  const unsub = onAuthStateChanged(fb.auth, async (user) => {
    if (disposed) return;
    if (!user && suppressSignedOut) {
      suppressSignedOut = false;
      return;
    }
    const mine = ++seq;
    const stale = (): boolean => disposed || mine !== seq;
    if (!user) {
      cb({ status: 'signed-out' });
      return;
    }
    const email = user.email ?? '';
    let access: Access;
    try {
      const snap = await getDoc(doc(fb.db, 'config', 'allowlist'));
      access = checkAccess(user.email, snap.exists() ? (snap.data() as Allowlist) : null);
    } catch (err) {
      if (stale()) return;
      if ((err as { code?: string })?.code === 'permission-denied') {
        access = 'denied';
      } else {
        cb({ status: 'error', message: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
    if (stale()) return;
    if (access === 'denied') {
      cb({ status: 'denied', email });
      suppressSignedOut = true;
      try {
        await signOut(fb.auth);
      } catch {
        suppressSignedOut = false;
      }
      return;
    }
    cb({ status: 'ready', uid: user.uid, isAdmin: access === 'admin', ...profileOf(user) });
  });
  return () => {
    disposed = true;
    unsub();
  };
}
