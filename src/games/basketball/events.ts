/**
 * Sucesos que se ven entre dos fotogramas (canasta, mate, tapón, robo), para la sensación de
 * juice.ts. Puro y solo de dibujo: se deduce de lo que ya se pinta, igual en los dos navegadores.
 */
import { RIM } from './config'
import type { BcView } from './controller'
import type { Side, Vec } from './types'

export type MatchEvent = { kind: 'basket' | 'dunk'; by: Side; at: Vec } | { kind: 'block' | 'steal'; by: Side | null; at: Vec }

/** Un tiro que desaparece a menos de esto de llegar al aro es un fallo, no un tapón (ms). */
const LAND_MS = 90
/** Un salto mayor del balón (u) es un saque, no un robo. */
const JUMP = 170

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
    if (shot || charge) return [{ kind: 'block', by: null, at }]
  }
  if (a.owner && b.owner && a.owner !== b.owner && !a.shot && !b.shot && Math.hypot(b.ball.x - a.ball.x, b.ball.y - a.ball.y) < JUMP) {
    return [{ kind: 'steal', by: b.owner, at }]
  }
  return []
}
