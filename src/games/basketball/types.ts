// Tipos del mundo del baloncesto (sin dependencias).
export type Vec = { x: number; y: number }
export type Body = Vec & { vx: number; vy: number }
/** El anfitrión y el invitado ven la misma pista; ninguno se gira. */
export type Side = 'host' | 'guest'
/** Balón con altura (z sobre el suelo, vz vertical). */
export type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number }
/**
 * Tiro en el aire. `n` = número de tiro (no sumar dos veces), `by` quien tira, `from` donde
 * soltó, `t`/`T` ms transcurridos / duración del vuelo, `make` si entra (decidido al soltar),
 * `seed` para el rebote en el aro (igual en los dos lados).
 */
export type ShotInFlight = {
  n: number
  by: Side
  points: 2 | 3
  make: boolean
  from: Vec
  t: number
  T: number
  seed: number
}
export type Player = Body & {
  fx: number
  fy: number
  state: 'free' | 'dribble' | 'steal' | 'stunned' | 'shooting'
  stateMs: number
  dribbleCd: number
  stealCd: number
  /** Medidor del tiro: ms con `shoot` mantenido (solo en estado 'shooting'). */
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
  /** Contador de tiros soltados (da el `n` de cada tiro). */
  shots: number
  /** `shoot` estaba pulsado en el tick anterior: cargar exige una pulsación nueva. */
  shootHeld: Record<Side, boolean>
  noTouch: Record<Side, number>
  lastPresses: Record<Side, { dribble: number; steal: number }>
}
