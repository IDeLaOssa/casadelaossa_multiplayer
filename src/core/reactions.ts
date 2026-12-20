import type { NetChannel } from './contracts'

export const REACTIONS = ['😂', '😱', '🔥', '👏', '😤', '🫡'] as const

/** Separación mínima entre dos reacciones del mismo jugador (al enviar y al recibir). */
export const REACTION_GAP_MS = 2000

export type ReactionMsg = { t: 'emo'; e: number }

export function isReactionMsg(d: unknown): d is ReactionMsg {
  if (typeof d !== 'object' || d === null) return false
  const x = d as Record<string, unknown>
  return x.t === 'emo' && typeof x.e === 'number' && Number.isInteger(x.e) && x.e >= 0 && x.e < REACTIONS.length
}

export type Reactions = {
  /** false si no han pasado 2000 ms desde el último envío (o el índice no vale). */
  send(i: number): boolean
  /** Avisa de las reacciones del rival y de las mías (`'me'`, para pintarlas). */
  on(cb: (from: 'me' | 'opponent', i: number) => void): () => void
}

/**
 * Capa sobre el canal en tiempo real: las reacciones `{t:'emo'}` no llegan al juego,
 * que recibe exactamente lo demás. Cualquier otro miembro del canal pasa tal cual.
 */
export function wrapWithReactions(net: NetChannel, now: () => number = Date.now): { net: NetChannel; reactions: Reactions } {
  const listeners = new Set<(from: 'me' | 'opponent', i: number) => void>()
  let lastSent = -Infinity
  let lastRecv = -Infinity

  const notify = (from: 'me' | 'opponent', i: number): void => {
    for (const cb of [...listeners]) {
      try {
        cb(from, i)
      } catch (e) {
        console.error('reacciones: error en un oyente', e)
      }
    }
  }

  // Un único oyente sobre el canal real; se crea al primer uso y se suelta al cerrar.
  let off: (() => void) | null = null
  const gameListeners = new Set<(data: unknown, from: 'me' | 'opponent') => void>()
  const ensure = (): void => {
    if (off) return
    off = net.onMessage((data, from) => {
      if (isReactionMsg(data)) {
        // Mis propias reacciones ya se avisaron al enviarlas: no se repiten.
        if (from !== 'opponent') return
        const t = now()
        if (t - lastRecv < REACTION_GAP_MS) return
        lastRecv = t
        notify('opponent', data.e)
        return
      }
      if (typeof data === 'object' && data !== null && (data as { t?: unknown }).t === 'emo') return // mal formado
      for (const cb of [...gameListeners]) cb(data, from)
    })
  }

  const wrapped: NetChannel = {
    send: (data) => net.send(data),
    onMessage(cb) {
      gameListeners.add(cb)
      ensure()
      return () => gameListeners.delete(cb)
    },
    history: () => net.history(),
    close() {
      off?.()
      off = null
      gameListeners.clear()
      listeners.clear()
      net.close()
    },
  }
  if (net.transport) wrapped.transport = () => net.transport!()
  if (net.route) wrapped.route = () => net.route!()

  const reactions: Reactions = {
    send(i) {
      if (!Number.isInteger(i) || i < 0 || i >= REACTIONS.length) return false
      const t = now()
      if (t - lastSent < REACTION_GAP_MS) return false
      lastSent = t
      net.send({ t: 'emo', e: i } satisfies ReactionMsg)
      notify('me', i)
      return true
    },
    on(cb) {
      listeners.add(cb)
      ensure() // sin esto las reacciones del rival no llegarían si el juego no escucha
      return () => listeners.delete(cb)
    },
  }
  return { net: wrapped, reactions }
}
