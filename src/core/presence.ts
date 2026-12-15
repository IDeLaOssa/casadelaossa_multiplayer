import {
  get,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  serverTimestamp,
  set,
  update,
} from 'firebase/database'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'

export type PresenceState = 'online' | 'playing' | 'offline'

/**
 * Marca al usuario como conectado desde esta pestaña. Cada llamada añade su
 * propia conexión en status/{uid}/connections/{id}; el usuario está offline
 * solo cuando no queda ninguna. Devuelve la función que cierra esta pestaña.
 */
export function startPresence(uid: string, fb: FirebaseHandles = getDefaultFirebase()): () => void {
  const statusRef = ref(fb.rtdb, `status/${uid}`)
  const connectionsRef = ref(fb.rtdb, `status/${uid}/connections`)
  const connRef = push(connectionsRef)
  let stopped = false
  let seq = 0

  const unsubInfo = onValue(ref(fb.rtdb, '.info/connected'), async (snap) => {
    if (snap.val() !== true || stopped) return
    const mine = ++seq
    try {
      // Si no hay otras pestañas, el estado arranca en 'online' (no hereda un 'playing' viejo).
      const others = await get(connectionsRef)
      if (stopped || mine !== seq) return
      const alone = !others.exists() || (Object.keys(others.val()).length === 1 && others.hasChild(connRef.key!))
      await onDisconnect(connRef).remove()
      if (stopped || mine !== seq) return
      await set(connRef, true)
      if (alone) await update(statusRef, { state: 'online', lastChanged: serverTimestamp() })
    } catch {
      // sin permisos o sin red: se reintenta en la próxima reconexión
    }
  })

  return () => {
    if (stopped) return
    stopped = true
    unsubInfo()
    void onDisconnect(connRef).cancel().catch(() => {})
    void remove(connRef).catch(() => {})
  }
}

export async function setPlaying(
  uid: string,
  playing: boolean,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<void> {
  await update(ref(fb.rtdb, `status/${uid}`), {
    state: playing ? 'playing' : 'online',
    lastChanged: serverTimestamp(),
  })
}

export function watchPresence(
  cb: (m: Record<string, PresenceState>) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): () => void {
  return onValue(ref(fb.rtdb, 'status'), (snap) => {
    const out: Record<string, PresenceState> = {}
    snap.forEach((child) => {
      const v = child.val() as { state?: PresenceState; connections?: Record<string, true> } | null
      const hasConn = !!v?.connections && Object.keys(v.connections).length > 0
      out[child.key!] = hasConn ? (v?.state ?? 'online') : 'offline'
    })
    cb(out)
  })
}
