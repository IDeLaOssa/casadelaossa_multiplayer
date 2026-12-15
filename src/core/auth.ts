import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getDefaultFirebase, type FirebaseHandles } from './firebase';

export type Allowlist = { emails: string[]; admins: string[] };
export type Access = 'allowed' | 'admin' | 'denied';
export type SessionState =
  | { status: 'signed-out' }
  | { status: 'denied'; email: string }
  | { status: 'ready'; uid: string; isAdmin: boolean };

const norm = (s: string): string => s.trim().toLowerCase();

export function checkAccess(email: string | null, allowlist: Allowlist | null): Access {
  if (!email || !allowlist) return 'denied';
  const e = norm(email);
  if (allowlist.admins?.some((a) => norm(a) === e)) return 'admin';
  if (allowlist.emails?.some((a) => norm(a) === e)) return 'allowed';
  return 'denied';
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
  return onAuthStateChanged(fb.auth, async (user) => {
    const mine = ++seq;
    if (!user) {
      cb({ status: 'signed-out' });
      return;
    }
    const email = user.email ?? '';
    let access: Access = 'denied';
    try {
      const snap = await getDoc(doc(fb.db, 'config', 'allowlist'));
      access = checkAccess(user.email, snap.exists() ? (snap.data() as Allowlist) : null);
    } catch {
      access = 'denied'; // permission-denied u otro fallo: se trata como no autorizado
    }
    if (mine !== seq) return; // llegó un cambio de sesión más reciente
    if (access === 'denied') {
      await signOut(fb.auth).catch(() => {});
      cb({ status: 'denied', email });
      return;
    }
    cb({ status: 'ready', uid: user.uid, isAdmin: access === 'admin' });
  });
}
