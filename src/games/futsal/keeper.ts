import { BALL_R, FIELD_W, KEEPER_RANGE, TICK_HZ, keeperY } from './config'
import type { Keeper, KeeperLevel, Side, World } from './types'

export { KEEPER_RANGE }

/** Dificultad del portero: velocidad (u/s), retraso de reacción (ms) y error fijo de puntería (u). */
export const KEEPER_LEVELS: Record<KeeperLevel, { speed: number; reactMs: number; errPx: number }> = {
  facil: { speed: 170, reactMs: 220, errPx: 28 },
  normal: { speed: 230, reactMs: 150, errPx: 16 },
  dificil: { speed: 300, reactMs: 90, errPx: 6 },
}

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
 * X objetivo del portero de `side`: la proyección del balón sobre su línea si va hacia su
 * portería, o la x del balón si no. Usa el balón tal como estaba hace `reactMs` (historial de
 * posiciones) y suma el error fijo `errPx` hacia el centro (continuo en x = CX), sin aleatoriedad.
 */
export function keeperTarget(w: World, side: Side, level: KeeperLevel): number {
  const { reactMs, errPx } = KEEPER_LEVELS[level]
  const hist = w.ballHist
  const back = Math.round((reactMs / 1000) * TICK_HZ)
  const b = hist.length > 0 ? hist[Math.max(0, hist.length - 1 - back)] : w.ball
  const toward = side === 'host' ? b.vy > 1e-6 : b.vy < -1e-6
  let x = b.x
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
