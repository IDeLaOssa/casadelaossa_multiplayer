// Tipos del mundo del fútbol sala (sin dependencias, para que keeper.ts y physics.ts no se importen en círculo).
export type Vec = { x: number; y: number }
export type Body = Vec & { vx: number; vy: number }
/** El anfitrión defiende la portería de abajo (y = FIELD_H) y el invitado la de arriba (y = 0). */
export type Side = 'host' | 'guest'
export type KeeperLevel = 'facil' | 'normal' | 'dificil'
export type Player = Body & {
  fx: number
  fy: number
  state: 'free' | 'dribble' | 'steal' | 'stunned'
  stateMs: number
  dribbleCd: number
  stealCd: number
  charge: number
  charging: boolean
}
export type Keeper = { x: number; vx: number }
/**
 * Entrada de un jugador. `aim` es el punto del MUNDO al que apunta el ratón (null sin ratón);
 * solo desvía el chute (shotDir) y nunca viaja por la red.
 */
export type PlayerInput = { mx: number; my: number; shoot: boolean; dribble: number; steal: number; aim: Vec | null }
export type World = {
  tick: number
  ball: Body
  owner: Side | null
  noTouch: Record<Side, number>
  players: Record<Side, Player>
  keepers: Record<Side, Keeper>
  score: Record<Side, number>
  clockMs: number
  golden: boolean
  pauseMs: number
  kickoff: Side
  over: Side | null
  lastPresses: Record<Side, { dribble: number; steal: number }>
  keeperLevel: KeeperLevel
  /** Últimas posiciones del balón (la más reciente al final), para el retraso del portero. */
  ballHist: Body[]
}
/** Círculo contra el que rebota el balón suelto. `exitVy`: vy mínima (con su signo) tras el choque. */
export type Obstacle = { x: number; y: number; r: number; vx?: number; vy?: number; exitVy?: number }
