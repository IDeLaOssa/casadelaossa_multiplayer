// Tipos del mundo del baloncesto (sin dependencias).
export type Vec = { x: number; y: number }
export type Body = Vec & { vx: number; vy: number }
/** El anfitrión y el invitado ven la misma pista; ninguno se gira. */
export type Side = 'host' | 'guest'
/** Balón con altura (z sobre el suelo, vz vertical). */
export type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number }
/**
 * Provisional: la Task 3 lo sustituye por el definitivo (`shot.ts`). `n` es el número de
 * tiro (para no sumar dos veces) y `by` quien tira.
 */
export type ShotInFlight = { n: number; by: Side }
export type Player = Body & {
  fx: number
  fy: number
  state: 'free' | 'dribble' | 'steal' | 'stunned' | 'shooting'
  stateMs: number
  dribbleCd: number
  stealCd: number
  /** Medidor del tiro (ms mantenido); 0 hasta la Task 3. */
  meterMs: number
}
export type PlayerInput = { mx: number; my: number; shoot: boolean; dribble: number; steal: number }
export type World = {
  tick: number
  ball: Ball
  owner: Side | null
  /** Quién tuvo o tocó el balón por última vez. */
  lastTouch: Side | null
  /** Lado que debe sacar el balón fuera de la línea de 3 antes de poder tirar. */
  mustClear: Side | null
  players: Record<Side, Player>
  score: Record<Side, number>
  clockMs: number
  golden: boolean
  pauseMs: number
  over: Side | null
  shot: ShotInFlight | null
  noTouch: Record<Side, number>
  lastPresses: Record<Side, { dribble: number; steal: number }>
}
