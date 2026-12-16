import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { listenError } from './listen-error'

/** Tamaño máximo (caracteres) de la foto como data URL; coincide con las reglas. */
export const MENU_PHOTO_MAX = 700_000
export const MENU_PHOTO_PREFIX = 'data:image/jpeg;base64,'

/** Foto del menú (config/menuPhoto), en vivo. null si no hay. */
export function watchMenuPhoto(cb: (dataUrl: string | null) => void, fb: FirebaseHandles = getDefaultFirebase()): () => void {
  return onSnapshot(
    doc(fb.db, 'config', 'menuPhoto'),
    (snap) => {
      const data = snap.exists() ? (snap.data() as { data?: unknown }).data : null
      cb(typeof data === 'string' ? data : null)
    },
    listenError('foto del menú'),
  )
}

export async function saveMenuPhoto(dataUrl: string, fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await setDoc(doc(fb.db, 'config', 'menuPhoto'), { data: dataUrl, updatedAt: serverTimestamp() })
}

export async function clearMenuPhoto(fb: FirebaseHandles = getDefaultFirebase()): Promise<void> {
  await deleteDoc(doc(fb.db, 'config', 'menuPhoto'))
}
