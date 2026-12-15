import {
  collection, doc, getDocs, onSnapshot, orderBy, query, runTransaction, serverTimestamp,
} from 'firebase/firestore'
import type { NetChannel } from '../core/contracts'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'

const pad = (n: number) => String(n).padStart(6, '0')
const MAX_ATTEMPTS = 5

type Listener = (data: unknown, from: 'me' | 'opponent') => void

/**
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
        for (const cb of [...listeners]) cb(m.data, from)
      }
    },
    (err) => console.error('canal: error de escucha', err),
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
      queue = queue.then(() => writeRetrying(data)).catch((e) => console.error('canal: no se pudo enviar', e))
    },
    onMessage(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    async history() {
      const snap = await getDocs(query(col, orderBy('seq')))
      return snap.docs.map((d) => d.data().data as unknown)
    },
    close() {
      closed = true
      listeners.clear()
      unsub()
    },
  }
}
