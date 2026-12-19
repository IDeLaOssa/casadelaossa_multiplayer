/**
 * Animación de los muñecos (fútbol sala y baloncesto), solo visual: a partir de la posición en pantalla
 * de cada fotograma decide qué postura dibujar (de pie, zancadas, patada), el bote del cuerpo
 * y la inclinación. No depende de Phaser ni de la red: usa lo que ya se ve, así anima igual
 * al jugador propio, al rival (que llega interpolado) y a los porteros.
 */
import type { AvatarPose } from '../../shared/avatar/draw'
type Vec = { x: number; y: number }

export type Frame = 'stand' | 'runA' | 'pass' | 'runB' | 'kick'
export const FRAMES: readonly Frame[] = ['stand', 'runA', 'pass', 'runB', 'kick']

/** Postura de cada fotograma (u de la caja de 100 de drawAvatar). */
export const POSES: Record<Frame, AvatarPose> = {
  stand: {},
  runA: { lift: [6, 0], arms: 1 },
  pass: { lift: [1.5, 1.5] },
  runB: { lift: [0, 6], arms: -1 },
  kick: { lift: [0, 10], spread: [-1, 4], arms: -1.4 },
}

/** Velocidad (u de pantalla por segundo) a partir de la que se considera que corre. */
export const RUN_MIN_SPEED = 40
/** Distancia recorrida por cada fotograma del ciclo de carrera (4 por zancada doble). */
export const STRIDE_STEP = 14
/** Cuánto dura el gesto de patada tras soltar el chute (ms). */
export const KICK_MS = 220
/** Un salto mayor que esto entre fotogramas es un reposicionamiento (saque), no una carrera. */
const TELEPORT = 80
const RUN_CYCLE: readonly Frame[] = ['runA', 'pass', 'runB', 'pass']
const MAX_LEAN = 0.12 // rad
const LEAN_SPEED = 300 // u/s con la que se alcanza la inclinación máxima
const BOB = 2.5 // u de pantalla

export type AnimState = { frame: Frame; bob: number; tilt: number }

export type StrideAnimator = {
  /** `kicked`: acaba de soltar un chute (flanco de bajada de la carga). */
  update(at: Vec, now: number, kicked?: boolean): AnimState
}

export function createStrideAnimator(): StrideAnimator {
  let last: Vec | null = null
  let lastAt = 0
  let vx = 0
  let vy = 0
  let dist = 0
  let kickUntil = -Infinity

  return {
    update(at, now, kicked = false) {
      if (kicked) kickUntil = now + KICK_MS
      if (last) {
        const dt = (now - lastAt) / 1000
        const dx = at.x - last.x
        const dy = at.y - last.y
        const d = Math.hypot(dx, dy)
        if (d > TELEPORT) {
          vx = vy = 0
          dist = 0
        } else if (dt > 0) {
          // Media móvil: el rival llega a saltitos (interpolado) y así no tiembla.
          const a = Math.min(1, dt * 12)
          vx += (dx / dt - vx) * a
          vy += (dy / dt - vy) * a
          dist += d
        }
      }
      last = { x: at.x, y: at.y }
      lastAt = now
      const speed = Math.hypot(vx, vy)
      const moving = speed >= RUN_MIN_SPEED
      if (!moving) dist = 0
      const step = Math.floor(dist / STRIDE_STEP)
      const frame: Frame = now < kickUntil ? 'kick' : moving ? RUN_CYCLE[step % RUN_CYCLE.length] : 'stand'
      // Bote: arriba en los fotogramas de vuelo ('pass'), abajo al apoyar.
      const bob = moving && frame === 'pass' ? -BOB : 0
      const lean = Math.max(-1, Math.min(1, vx / LEAN_SPEED)) * MAX_LEAN
      const waddle = moving ? (frame === 'runA' ? -0.04 : frame === 'runB' ? 0.04 : 0) : 0
      return { frame, bob, tilt: lean + waddle }
    },
  }
}
