import type { Car } from './car'

const MAX_SAMPLES = 32

const lerp = (a: number, b: number, f: number) => a + (b - a) * f
/** Interpola un ángulo por el camino más corto. */
function lerpAngle(a: number, b: number, f: number): number {
  let d = b - a
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI))
  return a + d * f
}

/**
 * Coches recibidos del rival para dibujarlo con retraso e interpolado (como el mazo del air
 * hockey, con ángulo y velocidad). Una muestra en el mismo instante sustituye a la anterior.
 */
export function createCarTrack() {
  const buf: { c: Car; at: number }[] = []
  return {
    push(c: Car, atMs: number): void {
      const last = buf[buf.length - 1]
      if (last && atMs <= last.at) buf.pop()
      buf.push({ c: { ...c }, at: atMs })
      if (buf.length > MAX_SAMPLES) buf.shift()
    },
    /** Coche en `nowMs − delayMs`; sin posterior, la última muestra; sin ninguna, null. */
    sample(nowMs: number, delayMs: number): Car | null {
      if (buf.length === 0) return null
      const at = nowMs - delayMs
      let i = buf.length - 1
      while (i >= 0 && buf[i]!.at > at) i--
      if (i === buf.length - 1) return { ...buf[i]!.c }
      if (i < 0) return { ...buf[0]!.c }
      buf.splice(0, i)
      const a = buf[0]!
      const b = buf[1]!
      const f = (at - a.at) / (b.at - a.at)
      // La carga y el turbo, solo si los trae (sin valor es 0).
      const extra: Pick<Car, 'charge' | 'boost'> = {}
      if (b.c.charge) extra.charge = lerp(a.c.charge ?? 0, b.c.charge, f)
      if (b.c.boost) extra.boost = b.c.boost
      return {
        ...extra,
        x: lerp(a.c.x, b.c.x, f),
        y: lerp(a.c.y, b.c.y, f),
        vx: lerp(a.c.vx, b.c.vx, f),
        vy: lerp(a.c.vy, b.c.vy, f),
        angle: lerpAngle(a.c.angle, b.c.angle, f),
        skid: lerp(a.c.skid, b.c.skid, f),
      }
    },
    clear(): void {
      buf.length = 0
    },
  }
}

/** Retraso con el que se dibuja el coche rival: menos en p2p, donde los st llegan más a menudo. */
export const RIVAL_DELAY_MS = { p2p: 50, relay: 100, store: 100 } as const
