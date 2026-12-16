/** Retraso con el que el invitado dibuja las instantáneas del anfitrión. */
export const INTERP_DELAY_MS = 100

const MAX_SNAPS = 32

/**
 * Buffer de instantáneas del invitado. `interpolate` mezcla dos mundos,
 * `tick` ordena las instantáneas y `score` detecta los goles (a través de
 * un gol no se interpola: las piezas se recolocan de golpe).
 */
export function createSnapBuffer<W>(
  interpolate: (a: W, b: W, f: number) => W,
  tick: (w: W) => number,
  score: (w: W) => { host: number; guest: number },
) {
  const buf: { s: W; at: number }[] = []

  return {
    /** Guarda una instantánea recibida en `atMs`. Descarta un tick igual o anterior al último. */
    push(s: W, atMs: number): void {
      const last = buf[buf.length - 1]
      if (last && tick(s) <= tick(last.s)) return
      buf.push({ s, at: atMs })
      if (buf.length > MAX_SNAPS) buf.shift()
    },

    /**
     * Mundo en `nowMs − INTERP_DELAY_MS`, interpolado entre las dos instantáneas
     * que lo rodean. Sin posterior, la última; antes de todas, la primera.
     */
    sample(nowMs: number): W | null {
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
      const sa = score(a.s)
      const sb = score(b.s)
      if (sa.host !== sb.host || sa.guest !== sb.guest) return b.s
      const f = b.at > a.at ? (at - a.at) / (b.at - a.at) : 1
      return interpolate(a.s, b.s, f)
    },
  }
}
