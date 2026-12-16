import type { Body, World } from './physics'

/** Retraso con el que el invitado dibuja las instantáneas del anfitrión. */
export const INTERP_DELAY_MS = 100

/** Una instantánea tiene la misma forma que el mundo del anfitrión. */
export type Snap = World

const MAX_SNAPS = 32

const lerp = (a: number, b: number, f: number) => a + (b - a) * f
const lerpBody = (a: Body, b: Body, f: number): Body => ({
  x: lerp(a.x, b.x, f),
  y: lerp(a.y, b.y, f),
  vx: lerp(a.vx, b.vx, f),
  vy: lerp(a.vy, b.vy, f),
})

export function createSnapBuffer() {
  const buf: { s: Snap; at: number }[] = []

  return {
    /** Guarda una instantánea recibida en `atMs`. Descarta un tick igual o anterior al último. */
    push(s: Snap, atMs: number): void {
      const last = buf[buf.length - 1]
      if (last && s.tick <= last.s.tick) return
      buf.push({ s, at: atMs })
      if (buf.length > MAX_SNAPS) buf.shift()
    },

    /**
     * Mundo en `nowMs − INTERP_DELAY_MS`: interpola disco y mazos entre las dos
     * instantáneas que lo rodean. Sin posterior, la última; antes de todas, la primera.
     */
    sample(nowMs: number): Snap | null {
      if (buf.length === 0) return null
      const at = nowMs - INTERP_DELAY_MS
      let i = buf.length - 1
      while (i >= 0 && buf[i].at > at) i--
      if (i === buf.length - 1) return buf[i].s
      if (i < 0) return buf[0].s
      // Las anteriores a la de la izquierda ya no harán falta.
      buf.splice(0, i)
      const a = buf[0]
      const b = buf[1]
      // Tras un gol el disco se recoloca de golpe: no se interpola a través de él.
      if (a.s.score.host !== b.s.score.host || a.s.score.guest !== b.s.score.guest) return b.s
      const f = b.at > a.at ? (at - a.at) / (b.at - a.at) : 1
      return {
        ...a.s,
        puck: lerpBody(a.s.puck, b.s.puck, f),
        mallets: { host: lerpBody(a.s.mallets.host, b.s.mallets.host, f), guest: lerpBody(a.s.mallets.guest, b.s.mallets.guest, f) },
        score: { ...a.s.score },
      }
    },
  }
}
