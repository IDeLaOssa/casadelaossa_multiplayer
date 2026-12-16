import {
  collection, doc, onSnapshot, orderBy, query, runTransaction, serverTimestamp,
} from 'firebase/firestore'
import type { NetChannel } from '../core/contracts'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'

const pad = (n: number) => String(n).padStart(6, '0')
const MAX_ATTEMPTS = 5

function safeCall(cb: Listener, data: unknown, from: 'me' | 'opponent') {
  try {
    cb(data, from)
  } catch (e) {
    console.error('canal: error en un oyente', e)
  }
}

type Listener = (data: unknown, from: 'me' | 'opponent') => void

/**
 * Uso: los juegos reconstruyen su estado solo con onMessage (que reproduce de
 * forma síncrona todo lo ya entregado y luego sigue en vivo); history() es una
 * instantánea de conveniencia, coherente con ese mismo registro.
 *
 * Canal de partida por turnos sobre matches/{id}/messages/{seq}. Entrega cada
 * seq una sola vez y en orden; los envíos propios se serializan en una cola.
 */
export function createFirestoreChannel(
  matchId: string,
  myUid: string,
  fb: FirebaseHandles = getDefaultFirebase(),
): NetChannel {
  const col = collection(fb.db, 'matches', matchId, 'messages')
  const listeners = new Set<Listener>()
  const delivered = new Set<number>()
  const log: { data: unknown; from: 'me' | 'opponent' }[] = []
  let markReady!: () => void
  const ready = new Promise<void>((r) => (markReady = r))
  let lastSeq = 0
  let closed = false
  let queue: Promise<void> = Promise.resolve()

  const unsub = onSnapshot(
    query(col, orderBy('seq')),
    (snap) => {
      const added = snap.docChanges()
        .filter((c) => c.type === 'added')
        .map((c) => c.doc.data() as { seq: number; from: string; data: unknown })
        .sort((a, b) => a.seq - b.seq)
      for (const m of added) {
        lastSeq = Math.max(lastSeq, m.seq)
        if (closed || delivered.has(m.seq)) continue
        delivered.add(m.seq)
        const from = m.from === myUid ? 'me' : 'opponent'
        log.push({ data: m.data, from })
        for (const cb of [...listeners]) safeCall(cb, m.data, from)
      }
      markReady()
    },
    (err) => {
      console.error('canal: error de escucha', err)
      markReady()
    },
  )

  async function write(data: unknown): Promise<void> {
    await runTransaction(fb.db, async (tx) => {
      let seq = lastSeq + 1
      for (;;) {
        const r = doc(col, pad(seq))
        if (!(await tx.get(r)).exists()) {
          tx.set(r, { seq, from: myUid, data, at: serverTimestamp() })
          return
        }
        seq++
      }
    })
  }

  async function writeRetrying(data: unknown): Promise<void> {
    for (let i = 1; ; i++) {
      try {
        return await write(data)
      } catch (e) {
        if (i >= MAX_ATTEMPTS || closed) throw e
        await new Promise((r) => setTimeout(r, 50 * i))
      }
    }
  }

  return {
    send(data) {
      if (closed) return
      queue = queue.then(() => writeRetrying(data)).catch((e) => console.error('canal: no se pudo enviar', e))
    },
    onMessage(cb) {
      for (const m of [...log]) safeCall(cb, m.data, m.from)
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    transport: () => 'store' as const,
    async history() {
      await ready
      return log.map((m) => m.data)
    },
    close() {
      closed = true
      markReady()
      listeners.clear()
      unsub()
    },
  }
}
