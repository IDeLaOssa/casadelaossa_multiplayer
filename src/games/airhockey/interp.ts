import type { Vec } from './physics'

/** Retraso con el que se dibuja el mazo rival: menos en p2p, donde llegan más a menudo. */
export const RIVAL_DELAY_MS = { p2p: 50, relay: 100, store: 100 } as const

const MAX_SAMPLES = 32

const lerp = (a: number, b: number, f: number) => a + (b - a) * f

/** Posiciones recibidas de un punto (el mazo rival) para dibujarlo con retraso e interpolado. */
export function createTrack() {
  const buf: { v: Vec; at: number }[] = []

  return {
    /** Guarda una posición recibida en `atMs`. Si llega otra en el mismo instante, la sustituye. */
    push(v: Vec, atMs: number): void {
      const last = buf[buf.length - 1]
      if (last && atMs <= last.at) buf.pop()
      buf.push({ v: { x: v.x, y: v.y }, at: atMs })
      if (buf.length > MAX_SAMPLES) buf.shift()
    },

    /**
     * Posición en `nowMs − delayMs`, interpolada entre las dos muestras que lo
     * rodean. Sin posterior, la última; antes de todas, la primera; sin ninguna, null.
     */
    sample(nowMs: number, delayMs: number): Vec | null {
      if (buf.length === 0) return null
      const at = nowMs - delayMs
      let i = buf.length - 1
      while (i >= 0 && buf[i].at > at) i--
      if (i === buf.length - 1) return { ...buf[i].v }
      if (i < 0) return { ...buf[0].v }
      // Las anteriores a la de la izquierda ya no harán falta.
      buf.splice(0, i)
      const a = buf[0]
      const b = buf[1]
      const f = (at - a.at) / (b.at - a.at)
      return { x: lerp(a.v.x, b.v.x, f), y: lerp(a.v.y, b.v.y, f) }
    },
  }
}
