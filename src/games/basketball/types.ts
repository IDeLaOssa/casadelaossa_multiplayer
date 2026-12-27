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
/** Tiro en suspensión (por tiempo), bandeja o mate. */
export type ShotKind = 'jump' | 'layup' | 'dunk'
/** Cómo se soltó un tiro en suspensión respecto del punto ideal. */
export type ShotTiming = 'veryEarly' | 'early' | 'green' | 'late' | 'veryLate'
export type ShotInFlight = {
  n: number
  by: Side
  points: 2 | 3
  make: boolean
  from: Vec
  t: number
  T: number
  seed: number
  /** Si falta, `jump`. */
  kind?: ShotKind
  /** Solo en suspensión: cómo se soltó y cuánta defensa tenía (0–1). Para el rótulo. */
  timing?: ShotTiming
  contest?: number
}
export type Player = Body & {
  fx: number
  fy: number
  state: 'free' | 'dribble' | 'steal' | 'stunned' | 'shooting' | 'fake'
  stateMs: number
  dribbleCd: number
  stealCd: number
  /** Medidor del tiro: ms con `shoot` mantenido (solo en estado 'shooting'). */
  meterMs: number
  /** Solo en la simulación propia (no viajan): recarga de la finta y si tiraba moviéndose al pulsar. */
  fakeCd?: number
  moving?: boolean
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
