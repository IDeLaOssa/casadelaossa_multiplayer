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
 * Usuarios (por app de Firebase) que esta pestaña ha marcado como jugando
 * con setPlaying. Tras un corte de red el servidor borra la conexión y, al
 * volver, la reconexión reescribe el estado: con esto se reescribe 'playing'
 * en vez de 'online' si seguimos en la partida.
 */
const wantPlaying = new Set<string>()
const playKey = (fb: FirebaseHandles, uid: string): string => `${fb.app.name}|${uid}`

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
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const connect = async (attempt: number): Promise<void> => {
    const mine = ++seq
    try {
      // Si no hay otras pestañas, el estado arranca en 'online' (no hereda un
      // 'playing' viejo), salvo que esta pestaña esté en una partida: tras un
      // corte de red se recupera 'playing'.
      const others = await get(connectionsRef)
      if (stopped || mine !== seq) return
      const alone = !others.exists() || (Object.keys(others.val()).length === 1 && others.hasChild(connRef.key!))
      await onDisconnect(connRef).remove()
      if (stopped || mine !== seq) return
      await set(connRef, true)
      const playing = wantPlaying.has(playKey(fb, uid))
      if (alone || playing) await update(statusRef, { state: playing ? 'playing' : 'online', lastChanged: serverTimestamp() })
    } catch (err) {
      console.error(`presencia: no se pudo registrar la conexión de ${uid} (intento ${attempt})`, err)
      if (attempt < 2 && !stopped) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (!stopped) void connect(attempt + 1)
        }, 2000)
      }
    }
  }

  const unsubInfo = onValue(ref(fb.rtdb, '.info/connected'), (snap) => {
    if (snap.val() !== true || stopped) return
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    void connect(1)
  })

  return () => {
    if (stopped) return
    stopped = true
    wantPlaying.delete(playKey(fb, uid))
    unsubInfo()
    if (retryTimer) clearTimeout(retryTimer)
    // No se cancela el onDisconnect: si el remove no llega (sin red), el servidor limpia al detectar la caída.
    void remove(connRef).catch((e) => console.error('presencia: no se pudo cerrar la conexión', e))
  }
}

export async function setPlaying(
  uid: string,
  playing: boolean,
  fb: FirebaseHandles = getDefaultFirebase(),
): Promise<void> {
  if (playing) wantPlaying.add(playKey(fb, uid))
  else wantPlaying.delete(playKey(fb, uid))
  await update(ref(fb.rtdb, `status/${uid}`), {
    state: playing ? 'playing' : 'online',
    lastChanged: serverTimestamp(),
  })
}

export function watchPresence(
  cb: (m: Record<string, PresenceState>) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
  onError?: () => void,
): () => void {
  return onValue(
    ref(fb.rtdb, 'status'),
    (snap) => {
      const out: Record<string, PresenceState> = {}
      snap.forEach((child) => {
        const v = child.val() as { state?: PresenceState; connections?: Record<string, true> } | null
        const hasConn = !!v?.connections && Object.keys(v.connections).length > 0
        out[child.key!] = hasConn ? (v?.state ?? 'online') : 'offline'
      })
      cb(out)
    },
    // Al cerrar sesión o salir de la lista blanca, las reglas cortan la escucha.
    (err) => {
      console.warn('presencia: escucha cortada', (err as { code?: string })?.code ?? err)
      onError?.()
    },
  )
}
