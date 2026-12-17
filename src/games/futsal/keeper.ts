import { BALL_R, FIELD_W, KEEPER_RANGE, TICK_HZ, keeperY } from './config'
import type { Keeper, KeeperLevel, Side, World } from './types'

export { KEEPER_RANGE }

/**
 * Dificultad del portero: velocidad (u/s), retraso de reacción (ms), error fijo de puntería (u)
 * y `track`, cuánto sigue la x del balón cuando no hay tiro y el balón está lejos (0 = se queda
 * en el centro, 1 = se pone en su línea). Valores ajustados simulando juego con teclado (tests
 * «jugando con teclado»): fácil deja entrar tiros rectos colocados; difícil casi solo los cercanos.
 */
export const KEEPER_LEVELS: Record<KeeperLevel, { speed: number; reactMs: number; errPx: number; track: number }> = {
  facil: { speed: 160, reactMs: 250, errPx: 30, track: 0.3 },
  normal: { speed: 220, reactMs: 160, errPx: 16, track: 0.55 },
  dificil: { speed: 260, reactMs: 110, errPx: 10, track: 0.5 },
}

/** Solo un balón más rápido que esto hacia la portería es un tiro (conducir va a ≤ 240 u/s). */
const SHOT_VY = 400
/** A menos de esta distancia de su línea, el portero va pasando de `track` a seguir del todo la x del balón. */
const NEAR_DIST = 200

const CX = FIELD_W / 2
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Pliega una x proyectada como si el balón rebotase en las bandas laterales. */
function foldX(x: number): number {
  const lo = BALL_R
  const span = FIELD_W - 2 * BALL_R
  const m = (((x - lo) % (2 * span)) + 2 * span) % (2 * span)
  return lo + (m <= span ? m : 2 * span - m)
}

/**
 * X objetivo del portero de `side`: la proyección del balón sobre su línea si es un tiro hacia
 * su portería (|vy| > SHOT_VY), o si no un punto entre el centro y la x del balón (`track`, que
 * sube a 1 cuando el balón se acerca a su línea). Usa el balón tal como estaba hace `reactMs` (historial de
 * posiciones) y suma el error fijo `errPx` hacia el centro (continuo en x = CX), sin aleatoriedad.
 */
export function keeperTarget(w: World, side: Side, level: KeeperLevel): number {
  const { reactMs, errPx, track } = KEEPER_LEVELS[level]
  const hist = w.ballHist
  const back = Math.round((reactMs / 1000) * TICK_HZ)
  const b = hist.length > 0 ? hist[Math.max(0, hist.length - 1 - back)] : w.ball
  const toward = side === 'host' ? b.vy > SHOT_VY : b.vy < -SHOT_VY
  const near = Math.max(0, 1 - Math.abs(keeperY(side) - b.y) / NEAR_DIST)
  let x = CX + (b.x - CX) * (track + (1 - track) * near)
  if (toward) {
    const t = (keeperY(side) - b.y) / b.vy
    if (t > 0) x = foldX(b.x + b.vx * t)
  }
  x += clamp(CX - x, -errPx, errPx) // continuo: se anula en el centro
  return clamp(x, CX - KEEPER_RANGE, CX + KEEPER_RANGE)
}

/** Mueve al portero hacia `target` como mucho `speed·dt`, dentro de su rango. */
export function stepKeeper(k: Keeper, target: number, speed: number, dt: number): Keeper {
  if (!(dt > 0)) return { ...k }
  const maxMove = speed * dt
  const want = clamp(target, CX - KEEPER_RANGE, CX + KEEPER_RANGE) - k.x
  const move = clamp(want, -maxMove, maxMove)
  return { x: clamp(k.x + move, CX - KEEPER_RANGE, CX + KEEPER_RANGE), vx: move / dt }
}
