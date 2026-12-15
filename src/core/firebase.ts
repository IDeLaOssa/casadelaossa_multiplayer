import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, type Database } from 'firebase/database';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDFQvMsKU54sCUBaDtD48-7IIjs93W1wbU',
  authDomain: 'casadelaossa-multiplayer.firebaseapp.com',
  databaseURL: 'https://casadelaossa-multiplayer-default-rtdb.europe-west1.firebasedatabase.app',
  projectId: 'casadelaossa-multiplayer',
  storageBucket: 'casadelaossa-multiplayer.firebasestorage.app',
  messagingSenderId: '340934533104',
  appId: '1:340934533104:web:7284979f14031b73544735',
};

export type FirebaseHandles = { app: FirebaseApp; auth: Auth; db: Firestore; rtdb: Database };

const DEFAULT_NAME = '[DEFAULT]';

/** Crea (sin efectos al importar) una app de Firebase con el nombre dado. */
const cache = new Map<string, FirebaseHandles>();

export function createFirebase(name: string = DEFAULT_NAME): FirebaseHandles {
  const cached = cache.get(name);
  if (cached) return cached;
  const app = initializeApp(firebaseConfig, name);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const rtdb = getDatabase(app);
  if (import.meta.env.VITE_USE_EMULATORS === 'true') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectDatabaseEmulator(rtdb, '127.0.0.1', 9000);
  }
  const handles = { app, auth, db, rtdb };
  cache.set(name, handles);
  return handles;
}

export function getDefaultFirebase(): FirebaseHandles {
  return createFirebase();
}
