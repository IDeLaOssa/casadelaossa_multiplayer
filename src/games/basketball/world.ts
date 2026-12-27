// Piezas del mundo compartidas por physics.ts y shot.ts (evita el ciclo de imports):
// geometría de la línea de 3, jugadores nuevos, saque, y la copia profunda del mundo.
import {
  BALL_R,
  BASKET_PAUSE_MS,
  CHECK,
  CHECK_GAP,
  CORNER_Y0,
  CORNER_Y1,
  PLAYER_R,
  RIM,
  THREE_R,
} from './config'
import type { Player, Side, Vec, World } from './types'

/** Distancia del centro del jugador al del balón que lleva. */
export const CARRY_DIST = PLAYER_R + BALL_R + 2

/** Fuera de la línea de 3: más allá del arco o más allá de las rectas de esquina. */
export function isThree(p: Vec): boolean {
  if (p.y <= CORNER_Y0 || p.y >= CORNER_Y1) return true
  return Math.hypot(p.x - RIM.x, p.y - RIM.y) > THREE_R
}

export function newPlayer(x: number, y: number): Player {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    fx: 1,
    fy: 0,
    state: 'free',
    stateMs: 0,
    dribbleCd: 0,
    stealCd: 0,
    meterMs: 0,
    fakeCd: 0,
    moving: false,
  }
}

/** Posiciones de saque: `to` con el balón en CHECK, el otro CHECK_GAP u hacia el aro. */
export function checkPositions(to: Side): Pick<World, 'ball' | 'players'> {
  const keeper = newPlayer(CHECK.x - CARRY_DIST, CHECK.y)
  const rival = newPlayer(CHECK.x + CHECK_GAP, CHECK.y)
  rival.fx = -1
  return {
    ball: { x: CHECK.x, y: CHECK.y, z: 0, vx: 0, vy: 0, vz: 0 },
    players: to === 'host' ? { host: keeper, guest: rival } : { host: rival, guest: keeper },
  }
}

/** Saque de `to` tras canasta (o inicio): balón en CHECK, rival más cerca del aro, sin mustClear. */
export function checkReset(w: World, to: Side): World {
  const next = cloneWorld(w)
  Object.assign(next, checkPositions(to))
  next.owner = to
  next.lastTouch = to
  next.mustClear = null
  next.shot = null
  next.noTouch = { host: 0, guest: 0 }
  next.pauseMs = BASKET_PAUSE_MS
  return next
}

/** Copia profunda: la única copia del mundo; si `World` crece, se actualiza solo aquí. */
export function cloneWorld(w: World): World {
  return {
    ...w,
    ball: { ...w.ball },
    noTouch: { ...w.noTouch },
    players: { host: { ...w.players.host }, guest: { ...w.players.guest } },
    score: { ...w.score },
    shot: w.shot ? { ...w.shot, from: { ...w.shot.from } } : null,
    shootHeld: { ...w.shootHeld },
    lastPresses: {
      host: { ...w.lastPresses.host },
      guest: { ...w.lastPresses.guest },
    },
  }
}

