import type { NetChannel } from '../core/contracts'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'
import { createRelay } from './rtdb-relay'
import { createWebRtc } from './webrtc'

type RealtimeParams = {
  matchId: string
  myUid: string
  oppUid: string
  isHost: boolean
  fb?: FirebaseHandles
  deps?: { relay?: typeof createRelay; webrtc?: typeof createWebRtc }
}

/** Solo para la e2e: con emuladores, `localStorage['net-force-relay'] = '1'` desactiva WebRTC. */
function forceRelay(): boolean {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return false
  try {
    return localStorage.getItem('net-force-relay') === '1'
  } catch {
    return false
  }
}

/**
 * Canal de acción en tiempo real. Envía por el relé de RTDB desde el primer
 * momento y, mientras negocia WebRTC en paralelo, sigue usándolo; cuando el
 * DataChannel se abre pasa a enviar por él, y si se cae vuelve al relé.
 * Recibe por los dos transportes. No reproduce historial.
 */
export function createRealtimeChannel(p: RealtimeParams): NetChannel {
  const fb = p.fb ?? getDefaultFirebase()
  const relay = (p.deps?.relay ?? createRelay)(p.matchId, p.myUid, p.oppUid, fb)
  const link = forceRelay()
    ? null
    : (p.deps?.webrtc ?? createWebRtc)({ matchId: p.matchId, myUid: p.myUid, oppUid: p.oppUid, isHost: p.isHost, fb })

  const listeners = new Set<(data: unknown, from: 'me' | 'opponent') => void>()
  let closed = false

  const deliver = (data: unknown): void => {
    if (closed) return
    for (const cb of [...listeners]) {
      try {
        cb(data, 'opponent')
      } catch (e) {
        console.error('canal: error en un oyente', e)
      }
    }
  }
  relay.onMessage(deliver)
  link?.onMessage(deliver)

  return {
    send(data) {
      if (closed) return
      if (link?.isOpen()) link.send(data)
      else relay.send(data)
    },
    onMessage(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    history: () => Promise.resolve([]),
    transport: () => (!closed && link?.isOpen() ? 'p2p' : 'relay'),
    route: () => (!closed && link?.isOpen() ? link.route() : null),
    close() {
      if (closed) return
      closed = true
      listeners.clear()
      link?.close()
      // El relé borra rtc/{matchId}/{myUid} (señalización incluida).
      void relay.close().catch((e) => console.error('canal: no se pudo cerrar el relé', e))
    },
  }
}
