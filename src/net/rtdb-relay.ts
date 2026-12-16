import {
  get,
  onChildAdded,
  onDisconnect,
  orderByKey,
  push,
  query,
  ref,
  remove,
  startAfter,
  type DatabaseReference,
} from 'firebase/database'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'

export const RTC_ROOT = 'rtc'

/** Los envíos propios se borran pasado este tiempo. */
const PRUNE_AGE_MS = 3000
const PRUNE_EVERY_MS = 500

export type Relay = {
  send(data: unknown): void
  onMessage(cb: (data: unknown) => void): () => void
  close(): Promise<void>
}

/**
 * Relé por Realtime Database: cada lado empuja sus mensajes en
 * rtc/{matchId}/{uid}/relay y escucha los del rival. Sirve de transporte
 * inmediato mientras WebRTC negocia y de respaldo si no llega a abrirse.
 */
export function createRelay(
  matchId: string,
  myUid: string,
  oppUid: string,
  fb: FirebaseHandles = getDefaultFirebase(),
): Relay {
  const myRelay = ref(fb.rtdb, `${RTC_ROOT}/${matchId}/${myUid}/relay`)
  const listeners = new Set<(data: unknown) => void>()
  const sent: { key: string; at: number }[] = []
  let closed = false

  const oppRelay = ref(fb.rtdb, `${RTC_ROOT}/${matchId}/${oppUid}/relay`)
  const myNode = ref(fb.rtdb, `${RTC_ROOT}/${matchId}/${myUid}`)
  let unsub: (() => void) | null = null

  const deliver = (raw: unknown): void => {
    if (closed) return
    let data: unknown
    try {
      data = JSON.parse((raw as { d: string }).d)
    } catch (e) {
      console.error('relé: mensaje corrupto ignorado', e)
      return
    }
    for (const cb of [...listeners]) {
      try {
        cb(data)
      } catch (e) {
        console.error('relé: error en un oyente', e)
      }
    }
  }

  // Restos de una carga anterior: se borran solo los del relé (la señalización vive al lado).
  void remove(myRelay).catch((e) => console.error('relé: no se pudo limpiar restos', e))
  void onDisconnect(myNode).remove().catch((e) => console.error('relé: no se pudo registrar onDisconnect', e))

  // Solo se entregan los mensajes posteriores a la suscripción: se averigua la
  // clave máxima ya existente y se escucha a partir de ella.
  void (async () => {
    let maxKey: string | null = null
    try {
      const snap = await get(oppRelay)
      if (snap.exists()) maxKey = Object.keys(snap.val() as Record<string, unknown>).sort().pop() ?? null
    } catch (e) {
      console.error('relé: no se pudo leer el estado inicial', e)
    }
    if (closed) return
    unsub = onChildAdded(
      maxKey === null ? query(oppRelay, orderByKey()) : query(oppRelay, orderByKey(), startAfter(maxKey)),
      (snap) => deliver(snap.val()),
      // Al cerrar sesión o terminar la partida las reglas pueden cortar la escucha.
      (err) => console.warn('relé: escucha cortada', (err as { code?: string })?.code ?? err),
    )
  })()

  const prune = (): void => {
    const limit = Date.now() - PRUNE_AGE_MS
    while (sent.length && sent[0].at < limit) {
      const entry = sent.shift()!
      void remove(ref(fb.rtdb, `${RTC_ROOT}/${matchId}/${myUid}/relay/${entry.key}`)).catch((e) => {
        console.error('relé: no se pudo podar', e)
        if (!closed) sent.unshift(entry)
      })
    }
  }
  const timer = setInterval(prune, PRUNE_EVERY_MS)

  return {
    send(data) {
      if (closed) return
      const r: DatabaseReference = push(myRelay, { d: JSON.stringify(data) })
      sent.push({ key: r.key!, at: Date.now() })
      void Promise.resolve(r).catch((e) => console.error('relé: no se pudo enviar', e))
    },
    onMessage(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    async close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      unsub?.()
      listeners.clear()
      sent.length = 0
      try {
        await remove(myNode)
        await onDisconnect(myNode).cancel()
      } catch (e) {
        console.error('relé: no se pudo borrar el nodo propio', e)
      }
    },
  }
}
