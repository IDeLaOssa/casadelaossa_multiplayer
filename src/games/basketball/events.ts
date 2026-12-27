/**
 * Sucesos que se ven entre dos fotogramas (canasta, mate, tapón, robo), para la sensación de
 * juice.ts. Puro y solo de dibujo: se deduce de lo que ya se pinta, igual en los dos navegadores.
 */
import { RIM } from './config'
import type { BcView } from './controller'
import { reboundAngle } from './shot'
import type { Ball, ShotInFlight, Side, Vec } from './types'

export type MatchEvent = { kind: 'basket' | 'dunk'; by: Side; at: Vec } | { kind: 'block' | 'steal'; by: Side | null; at: Vec }

/** Un tiro que desaparece a menos de esto de llegar al aro es un fallo, no un tapón (ms). */
const LAND_MS = 90
/** Un salto mayor del balón (u) es un saque, no un robo. */
const JUMP = 170
/** Cuánto puede apartarse el balón taponado de la línea aro → tirador: a un tiro y a una carga (dibujada con retraso). */
const BLOCK_SHOT_TOL = (10 * Math.PI) / 180
const BLOCK_CHARGE_TOL = (20 * Math.PI) / 180
/** El rebote de un fallo sale exactamente con el ángulo de su semilla (salvo redondeos de la red). */
const REBOUND_TOL = 0.01

/** Diferencia entre dos ángulos, en [0, π]. */
const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

/**
 * ¿Este balón suelto viene de un tapón y no de un fallo en el aro? Con fotogramas o mensajes
 * saltados el tiempo no basta: el tapón lo manda recto desde el aro hacia donde salió el tiro
 * (`from`), y el rebote sale con el ángulo de la semilla. Parado no se puede saber: tapón.
 */
function swatted(ball: Ball, from: Vec, shot: ShotInFlight | null): boolean {
  if (Math.hypot(ball.vx, ball.vy) < 1) return true
  const way = Math.atan2(ball.vy, ball.vx)
  if (shot && apart(way, reboundAngle(shot.seed)) < REBOUND_TOL) return false
  return apart(way, Math.atan2(from.y - RIM.y, from.x - RIM.x)) < (shot ? BLOCK_SHOT_TOL : BLOCK_CHARGE_TOL)
}

/** Color de las partículas de un suceso: de quien lo hace; sin autor (tapón), neutro. */
export function eventColor(by: Side | null, mySide: Side, c: { mine: number; rival: number; neutral: number }): number {
  return by === null ? c.neutral : by === mySide ? c.mine : c.rival
}

export function matchEvents(prev: BcView | null, v: BcView): MatchEvent[] {
  if (!prev) return []
  const a = prev.world
  const b = v.world
  const basket = v.lastBasket
  if (basket && basket.n !== prev.lastBasket?.n) {
    const dunk = a.shot?.kind === 'dunk' && a.shot.by === basket.by
    return [{ kind: dunk ? 'dunk' : 'basket', by: basket.by, at: { x: RIM.x, y: RIM.y } }]
  }
  if (b.pauseMs > 0) return []
  const at = { x: b.ball.x, y: b.ball.y }
  if (!b.shot && !b.owner) {
    const shot = a.shot && a.shot.t < a.shot.T - LAND_MS
    const charge = !a.shot && a.owner && a.players[a.owner].state === 'shooting'
    if ((shot && swatted(b.ball, a.shot!.from, a.shot)) || (charge && swatted(b.ball, a.ball, null))) {
      return [{ kind: 'block', by: null, at }]
    }
  }
  if (a.owner && b.owner && a.owner !== b.owner && !a.shot && !b.shot && Math.hypot(b.ball.x - a.ball.x, b.ball.y - a.ball.y) < JUMP) {
    return [{ kind: 'steal', by: b.owner, at }]
  }
  return []
}
