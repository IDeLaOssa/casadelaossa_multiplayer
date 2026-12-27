/**
 * Sucesos que se ven entre dos fotogramas (gol, robo, poste), para la sensación de juice.ts.
 * Puro y solo de dibujo: se deduce de lo que ya se pinta, igual en los dos navegadores.
 */
import { BALL_R, FIELD_H, FIELD_W, GOAL_W } from './config'
import type { FsView } from './controller'
import type { Body, Side, Vec } from './types'

export type MatchEvent =
  | { kind: 'goal'; by: Side; at: Vec }
  | { kind: 'steal'; by: Side; at: Vec }
  | { kind: 'post'; at: Vec }

const GOAL_L = (FIELD_W - GOAL_W) / 2
const POSTS: Vec[] = [0, FIELD_H].flatMap((y) => [{ x: GOAL_L, y }, { x: GOAL_L + GOAL_W, y }])
/** Holgura (u) para dar por tocado el poste: el balón se dibuja con una pequeña corrección. */
const POST_TOL = 3
/** Lo que se mira hacia delante de la trayectoria anterior (s): algo más que un fotograma. */
const LOOK_S = 0.05
/** Para contar como golpe: rapidez mínima (u/s) y cuánto cambia de rumbo (coseno de 15°). */
const POST_SPEED = 150
const POST_TURN_COS = Math.cos(Math.PI / 12)
/** Un salto mayor (u) es un saque, no un rebote. */
const JUMP = 80

function postHit(a: Body, b: Body): Vec | null {
  const va = Math.hypot(a.vx, a.vy)
  const vb = Math.hypot(b.vx, b.vy)
  if (va < POST_SPEED || Math.hypot(b.x - a.x, b.y - a.y) > JUMP) return null
  if ((a.vx * b.vx + a.vy * b.vy) / (va * vb || 1) > POST_TURN_COS) return null
  return (
    POSTS.find((p) => {
      // Distancia del poste a lo que iba a recorrer el balón.
      const t = Math.max(0, Math.min(LOOK_S, ((p.x - a.x) * a.vx + (p.y - a.y) * a.vy) / (va * va)))
      return Math.hypot(a.x + a.vx * t - p.x, a.y + a.vy * t - p.y) <= BALL_R + POST_TOL && Math.hypot(b.x - p.x, b.y - p.y) <= BALL_R * 4
    }) ?? null
  )
}

export function matchEvents(prev: FsView | null, v: FsView): MatchEvent[] {
  if (!prev) return []
  const a = prev.world
  const b = v.world
  const goal = v.lastGoal
  if (goal && goal.n !== prev.lastGoal?.n) {
    // En la línea de la portería que encaja (quien marca de anfitrión ataca hacia y = 0),
    // a la altura por la que iba el balón: el de ahora ya está en el saque.
    const x = Math.max(GOAL_L, Math.min(GOAL_L + GOAL_W, a.ball.x))
    return [{ kind: 'goal', by: goal.by, at: { x, y: goal.by === 'host' ? 0 : FIELD_H } }]
  }
  if (a.owner && b.owner && a.owner !== b.owner) return [{ kind: 'steal', by: b.owner, at: { x: b.ball.x, y: b.ball.y } }]
  if (!a.owner && !b.owner) {
    const p = postHit(a.ball, b.ball)
    if (p) return [{ kind: 'post', at: p }]
  }
  return []
}
