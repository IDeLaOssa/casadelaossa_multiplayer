/**
 * «Sensación» de un suceso, solo de dibujo: sacudida de cámara, micropausa, partículas y
 * vibración. No conoce ningún juego ni toca la simulación: cada juego dice qué pasa (`add`) y,
 * en cada fotograma, pregunta cuánto desplazar la cámara, si debe congelar el dibujo y qué
 * partículas pintar. Los instantes (`now`) son los ms de quien llama.
 */

export type Effect = {
  /** Sacudida de amplitud `px` (de pantalla) que se apaga en `ms`. */
  shake?: { px: number; ms: number }
  /** Micropausa del dibujo (ms). */
  freezeMs?: number
  vibrateMs?: number
  /** Partículas desde un punto, en las coordenadas en las que dibuje el juego. */
  burst?: { x: number; y: number; color: number; count?: number }
}

export type Particle = { x: number; y: number; r: number; color: number; alpha: number }

export type Juice = {
  add(effect: Effect, now: number): void
  /** Desplazamiento de la cámara (px de pantalla). */
  offset(now: number): { x: number; y: number }
  frozen(now: number): boolean
  particles(now: number): Particle[]
}

/** Partículas por suceso, como mucho. */
export const MAX_PARTICLES = 24
export const PARTICLE_MS = 450
export const PARTICLE_R = 4.5
/** Velocidad de salida de la partícula más rápida (unidades/s). */
const PARTICLE_SPEED = 320
/** Ángulo áureo: reparte las partículas sin azar. */
const SPREAD = 2.399963

export function createJuice(reduced: () => boolean): Juice {
  let shakes: { px: number; ms: number; at: number }[] = []
  let bursts: { x: number; y: number; color: number; count: number; at: number }[] = []
  let frozenUntil = -Infinity

  return {
    add({ shake, freezeMs, vibrateMs, burst }, now) {
      // Con movimiento reducido, nada de nada.
      if (reduced()) return
      shakes = shakes.filter((s) => now - s.at < s.ms)
      bursts = bursts.filter((b) => now - b.at < PARTICLE_MS)
      if (shake) shakes.push({ ...shake, at: now })
      if (freezeMs) frozenUntil = Math.max(frozenUntil, now + freezeMs)
      if (burst) bursts.push({ x: burst.x, y: burst.y, color: burst.color, count: Math.min(MAX_PARTICLES, burst.count ?? MAX_PARTICLES), at: now })
      if (vibrateMs) {
        try {
          navigator.vibrate?.(vibrateMs)
        } catch {
          // Sin permiso o sin motor: se juega igual.
        }
      }
    },
    offset(now) {
      // Manda la sacudida más fuerte en este instante.
      let amp = 0
      let age = 0
      for (const s of shakes) {
        const t = now - s.at
        const a = t >= 0 && t < s.ms ? s.px * (1 - t / s.ms) : 0
        if (a > amp) {
          amp = a
          age = t
        }
      }
      if (amp <= 0) return { x: 0, y: 0 }
      const phase = age / 12 + 1
      return { x: amp * Math.sin(phase), y: amp * Math.cos(phase) }
    },
    frozen: (now) => now < frozenUntil,
    particles(now) {
      const out: Particle[] = []
      for (const b of bursts) {
        const age = now - b.at
        if (age < 0 || age >= PARTICLE_MS) continue
        const k = age / PARTICLE_MS
        for (let i = 0; i < b.count; i++) {
          // Salen rápidas y se frenan.
          const d = PARTICLE_SPEED * (0.4 + 0.15 * ((i * 7) % 5)) * (age / 1000) * (1 - k / 2)
          out.push({ x: b.x + Math.cos(i * SPREAD) * d, y: b.y + Math.sin(i * SPREAD) * d, r: PARTICLE_R, color: b.color, alpha: 1 - k })
        }
      }
      return out
    },
  }
}
