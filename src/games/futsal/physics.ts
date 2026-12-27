import {
  AIM_MAX_DEG,
  AIM_TOUCH_MAX_DEG,
  CURVE_ACCEL,
  SPIN_HALF_LIFE_MS,
  SPIN_MIN,
  BALL_FRICTION_PER_S,
  BALL_HIST_MAX,
  BALL_MAX_SPEED,
  BALL_R,
  CARRY_TURN_RATE,
  CHARGE_MS,
  DRIBBLE_CD_MS,
  DRIBBLE_MS,
  DRIBBLE_SPEED,
  FIELD_H,
  FIELD_W,
  GOAL_PAUSE_MS,
  GOAL_W,
  KEEPER_E,
  KEEPER_MIN_EXIT,
  KEEPER_R,
  NO_TOUCH_MS,
  PLAYER_ACCEL,
  PLAYER_R,
  PLAYER_SPEED,
  PLAYER_SPEED_BALL,
  SHOT_MAX,
  SHOT_MIN,
  START_PAUSE_MS,
  STEAL_CD_MS,
  STEAL_MS,
  STEAL_REACH,
  STUN_MS,
  SUBSTEPS,
  TICK_HZ,
  WALL_E,
  keeperY,
  matchMs,
} from './config'
import { KEEPER_LEVELS, keeperTarget, stepKeeper } from './keeper'
import type { Body, KeeperLevel, Obstacle, Player, PlayerInput, Side, Vec, World } from './types'

export type {
  Body,
  Keeper,
  KeeperLevel,
  Obstacle,
  Player,
  PlayerInput,
  Side,
  Vec,
  World,
} from './types'
export { keeperY } from './config'

const GOAL_L = (FIELD_W - GOAL_W) / 2
const GOAL_R = GOAL_L + GOAL_W
const POSTS: Vec[] = [
  { x: GOAL_L, y: 0 },
  { x: GOAL_R, y: 0 },
  { x: GOAL_L, y: FIELD_H },
  { x: GOAL_R, y: FIELD_H },
]
const SIDES: Side[] = ['host', 'guest']
/** Distancia del centro del jugador al del balón que lleva. */
export const CARRY_DIST = PLAYER_R + BALL_R + 2

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const fin = (v: number) => (Number.isFinite(v) ? v : 0)

function newPlayer(side: Side): Player {
  return {
    x: FIELD_W / 2,
    y: side === 'host' ? 0.75 * FIELD_H : 0.25 * FIELD_H,
    vx: 0,
    vy: 0,
    fx: 0,
    fy: side === 'host' ? -1 : 1,
    state: 'free',
    stateMs: 0,
    dribbleCd: 0,
    stealCd: 0,
    charge: 0,
    charging: false,
  }
}

/** Posiciones de saque (balón al centro, jugadores y porteros en su sitio); no lee el reloj. */
export function startPositions(): Pick<World, 'ball' | 'players' | 'keepers'> {
  return {
    ball: { x: FIELD_W / 2, y: FIELD_H / 2, vx: 0, vy: 0 },
    players: { host: newPlayer('host'), guest: newPlayer('guest') },
    keepers: { host: { x: FIELD_W / 2, vx: 0 }, guest: { x: FIELD_W / 2, vx: 0 } },
  }
}

export function initialWorld(level: KeeperLevel = 'normal'): World {
  return {
    tick: 0,
    ...startPositions(),
    owner: null,
    noTouch: { host: 0, guest: 0 },
    score: { host: 0, guest: 0 },
    clockMs: matchMs(),
    golden: false,
    pauseMs: START_PAUSE_MS,
    kickoff: 'host',
    over: null,
    lastPresses: { host: { dribble: 0, steal: 0 }, guest: { dribble: 0, steal: 0 } },
    keeperLevel: level,
    ballHist: [],
  }
}

function cloneWorld(w: World): World {
  return {
    ...w,
    ball: { ...w.ball },
    noTouch: { ...w.noTouch },
    players: { host: { ...w.players.host }, guest: { ...w.players.guest } },
    keepers: { host: { ...w.keepers.host }, guest: { ...w.keepers.guest } },
    score: { ...w.score },
    ballHist: w.ballHist.map((b) => ({ ...b })),
    lastPresses: {
      host: { ...w.lastPresses.host },
      guest: { ...w.lastPresses.guest },
    },
  }
}

/** Movimiento de un jugador (aceleración, límites del campo); sin balón ni choques. */
export function movePlayer(
  p: Player,
  input: PlayerInput,
  dt: number,
  withBall: boolean,
  speedMul = 1,
): Player {
  const n = { ...p }
  if (!(dt > 0)) return n
  let mx = fin(input.mx)
  let my = fin(input.my)
  const len = Math.hypot(mx, my)
  if (len > 1) {
    mx /= len
    my /= len
  }
  if (len > 1e-6) {
    const tx = mx / Math.min(len, 1)
    const ty = my / Math.min(len, 1)
    if (withBall) turnToward(n, tx, ty, CARRY_TURN_RATE * dt)
    else {
      n.fx = tx
      n.fy = ty
    }
  }
  const max = (withBall ? PLAYER_SPEED_BALL : PLAYER_SPEED) * speedMul
  const tvx = mx * max
  const tvy = my * max
  let dvx = tvx - n.vx
  let dvy = tvy - n.vy
  const dl = Math.hypot(dvx, dvy)
  const maxDv = PLAYER_ACCEL * dt
  if (dl > maxDv) {
    dvx = (dvx / dl) * maxDv
    dvy = (dvy / dl) * maxDv
  }
  n.vx += dvx
  n.vy += dvy
  n.x += n.vx * dt
  n.y += n.vy * dt
  keepInField(n)
  return n
}

/** Gira la dirección de encare hacia (tx,ty) (unitario) como mucho `maxTurn` rad. */
function turnToward(p: Player, tx: number, ty: number, maxTurn: number) {
  const cur = Math.atan2(p.fy, p.fx)
  let delta = Math.atan2(ty, tx) - cur
  while (delta > Math.PI) delta -= 2 * Math.PI
  while (delta < -Math.PI) delta += 2 * Math.PI
  if (Math.abs(delta) <= maxTurn) {
    p.fx = tx
    p.fy = ty
    return
  }
  const a = cur + Math.sign(delta) * maxTurn
  p.fx = Math.cos(a)
  p.fy = Math.sin(a)
}

function keepInField(p: Player) {
  if (p.x < PLAYER_R) {
    p.x = PLAYER_R
    if (p.vx < 0) p.vx = 0
  } else if (p.x > FIELD_W - PLAYER_R) {
    p.x = FIELD_W - PLAYER_R
    if (p.vx > 0) p.vx = 0
  }
  if (p.y < PLAYER_R) {
    p.y = PLAYER_R
    if (p.vy < 0) p.vy = 0
  } else if (p.y > FIELD_H - PLAYER_R) {
    p.y = FIELD_H - PLAYER_R
    if (p.vy > 0) p.vy = 0
  }
}

/** Separa a los dos jugadores si se solapan: a partes iguales o, con `onlyA`, solo mueve `a`. */
function pushApart(a: Player, b: Player, onlyA = false) {
  const min = 2 * PLAYER_R
  let dx = b.x - a.x
  let dy = b.y - a.y
  let d = Math.hypot(dx, dy)
  if (d >= min) return
  if (d < 1e-9) {
    dx = 1
    dy = 0
    d = 1
  }
  const nx = dx / d
  const ny = dy / d
  const pa = onlyA ? min - d : (min - d) / 2
  const pb = min - d - pa
  a.x -= nx * pa
  a.y -= ny * pa
  b.x += nx * pb
  b.y += ny * pb
  keepInField(a)
  keepInField(b)
}

/** El portero es un círculo fijo para los jugadores: los saca de él y les quita la velocidad hacia él. */
function pushOutOfKeepers(w: World) {
  for (const s of SIDES) {
    const k = w.keepers[s]
    const ky = keeperY(s)
    for (const q of SIDES) {
      const p = w.players[q]
      const min = PLAYER_R + KEEPER_R
      let dx = p.x - k.x
      let dy = p.y - ky
      let d = Math.hypot(dx, dy)
      if (d >= min) continue
      if (d < 1e-9) {
        dx = 0
        dy = s === 'host' ? -1 : 1
        d = 1
      }
      const nx = dx / d
      const ny = dy / d
      p.x = k.x + nx * min
      p.y = ky + ny * min
      const vn = (p.vx - k.vx) * nx + p.vy * ny
      if (vn < 0) {
        p.vx -= vn * nx
        p.vy -= vn * ny
      }
      keepInField(p)
      // Contra la banda de fondo no hay sitio detrás del portero: se desliza hacia un lado.
      const ay = Math.abs(p.y - ky)
      if (Math.hypot(p.x - k.x, p.y - ky) < min - 1e-9 && ay < min) {
        const side = p.x === k.x ? (k.x < FIELD_W / 2 ? 1 : -1) : Math.sign(p.x - k.x)
        p.x = clamp(k.x + side * Math.sqrt(min * min - ay * ay), PLAYER_R, FIELD_W - PLAYER_R)
        if (p.vx * side < 0) p.vx = 0
      }
    }
  }
}

function limitSpeed(b: Body, max: number) {
  const s = Math.hypot(b.vx, b.vy)
  if (s > max) {
    b.vx = (b.vx / s) * max
    b.vy = (b.vy / s) * max
  }
}

/** Saca el balón de un círculo y refleja su velocidad relativa. Devuelve si lo tocaba. */
function collideCircle(p: Body, c: Obstacle, e: number): boolean {
  const r = c.r + BALL_R
  let dx = p.x - c.x
  let dy = p.y - c.y
  let d = Math.hypot(dx, dy)
  if (d >= r) return false
  if (d < 1e-9) {
    const rl = Math.hypot(p.vx, p.vy)
    if (rl > 1e-9) {
      dx = p.vx / rl
      dy = p.vy / rl
    } else {
      dx = 0
      dy = p.y < FIELD_H / 2 ? 1 : -1
    }
    d = 1
  }
  const nx = dx / d
  const ny = dy / d
  p.x = c.x + nx * r
  p.y = c.y + ny * r
  const cvx = c.vx ?? 0
  const cvy = c.vy ?? 0
  const vn = (p.vx - cvx) * nx + (p.vy - cvy) * ny
  if (vn < 0) {
    p.vx -= (1 + e) * vn * nx
    p.vy -= (1 + e) * vn * ny
  }
  if (c.exitVy !== undefined) {
    if (c.exitVy < 0 && p.vy > c.exitVy) p.vy = c.exitVy
    else if (c.exitVy > 0 && p.vy < c.exitVy) p.vy = c.exitVy
  }
  return true
}

/** Bandas; las de fondo solo existen fuera de la boca de gol. Devuelve si lo tocaba alguna. */
function collideWalls(p: Body): boolean {
  let hit = false
  if (p.x < BALL_R) {
    hit = true
    p.x = BALL_R
    if (p.vx < 0) p.vx = -p.vx * WALL_E
  } else if (p.x > FIELD_W - BALL_R) {
    hit = true
    p.x = FIELD_W - BALL_R
    if (p.vx > 0) p.vx = -p.vx * WALL_E
  }
  if (p.x < GOAL_L || p.x > GOAL_R) {
    if (p.y < BALL_R) {
      hit = true
      p.y = BALL_R
      if (p.vy < 0) p.vy = -p.vy * WALL_E
    } else if (p.y > FIELD_H - BALL_R) {
      hit = true
      p.y = FIELD_H - BALL_R
      if (p.vy > 0) p.vy = -p.vy * WALL_E
    }
  }
  return hit
}

function resolveBall(p: Body, obstacles: Obstacle[]) {
  let hit = false
  for (let i = 0; i < 3; i++) {
    for (const o of obstacles) hit = collideCircle(p, o, KEEPER_E) || hit
    for (const post of POSTS) hit = collideCircle(p, { ...post, r: 0 }, WALL_E) || hit
    hit = collideWalls(p) || hit
  }
  // Un rebote quita el efecto.
  if (hit) delete p.spin
  limitSpeed(p, BALL_MAX_SPEED)
}

/** Curva el balón según su efecto y lo va gastando. Sin efecto no toca nada. */
function curve(p: Body, h: number) {
  if (!p.spin) return
  const v = Math.hypot(p.vx, p.vy)
  if (v > 1e-9) {
    const a = (CURVE_ACCEL * p.spin * h) / v
    const { vx, vy } = p
    p.vx -= vy * a
    p.vy += vx * a
  }
  p.spin *= 0.5 ** ((h * 1000) / SPIN_HALF_LIFE_MS)
  if (Math.abs(p.spin) < SPIN_MIN) delete p.spin
}

function substep(p: Body, h: number, friction: number, obstacles: Obstacle[]) {
  p.x += p.vx * h
  p.y += p.vy * h
  curve(p, h)
  p.vx *= friction
  p.vy *= friction
  resolveBall(p, obstacles)
}

/**
 * Avanza el balón suelto `dt` s: fricción, bandas, postes y los obstáculos dados
 * (porteros, jugadores), con subpasos; sin goles ni posesión. Si llega a una portería
 * se queda en la boca (el gol lo decide quien lo simula).
 */
export function drift(
  ball: Body,
  dt: number,
  bodies: Obstacle[] = [],
): Body {
  const p = { ...ball }
  let left = dt
  while (left > 1e-9) {
    const d = Math.min(left, 1 / TICK_HZ)
    left -= d
    const h = d / SUBSTEPS
    const friction = BALL_FRICTION_PER_S ** h
    limitSpeed(p, BALL_MAX_SPEED)
    for (let i = 0; i < SUBSTEPS; i++) substep(p, h, friction, bodies)
  }
  p.y = clamp(p.y, -BALL_R, FIELD_H + BALL_R)
  return p
}

/** Los dos porteros como obstáculos del balón suelto (con su salida mínima). */
export function keeperObstacles(w: World): Obstacle[] {
  return SIDES.map((s) => ({
    x: w.keepers[s].x,
    y: keeperY(s),
    r: KEEPER_R,
    vx: w.keepers[s].vx,
    exitVy: s === 'host' ? -KEEPER_MIN_EXIT : KEEPER_MIN_EXIT,
  }))
}

/** Lado que marca si el centro del balón ha cruzado la línea entre los postes. */
function goalScorer(b: Vec): Side | null {
  if (Math.abs(b.x - FIELD_W / 2) >= GOAL_W / 2) return null
  if (b.y < 0) return 'host'
  if (b.y > FIELD_H) return 'guest'
  return null
}

/**
 * Si el balón llevado toca al portero, queda suelto y rebota con la regla del portero
 * (`KEEPER_E`, salida mínima); el que lo llevaba pierde la posesión. Devuelve si se soltó.
 */
function releaseAtKeeper(w: World): boolean {
  const holder = w.owner
  if (!holder) return false
  for (const o of keeperObstacles(w)) {
    if (Math.hypot(w.ball.x - o.x, w.ball.y - o.y) >= o.r + BALL_R) continue
    const p = w.players[holder]
    w.owner = null
    w.noTouch[holder] = NO_TOUCH_MS
    p.charging = false
    p.charge = 0
    endDribble(p)
    collideCircle(w.ball, o, KEEPER_E)
    collideWalls(w.ball)
    return true
  }
  return false
}

function carryBall(w: World, side: Side) {
  const p = w.players[side]
  w.ball.x = p.x + p.fx * CARRY_DIST
  w.ball.y = p.y + p.fy * CARRY_DIST
  w.ball.vx = p.vx
  w.ball.vy = p.vy
  delete w.ball.spin
}

/** Cuenta atrás de los temporizadores de un jugador (estado, recargas). */
function tickTimers(p: Player, dtMs: number) {
  p.dribbleCd = Math.max(0, p.dribbleCd - dtMs)
  p.stealCd = Math.max(0, p.stealCd - dtMs)
  if (p.state !== 'free') {
    p.stateMs = Math.max(0, p.stateMs - dtMs)
    if (p.stateMs <= 0) p.state = 'free'
  }
}

/**
 * Pulsaciones (regate, robo) y chute de `side`, antes de moverlo. Una pulsación nueva es un
 * contador distinto al último visto; se consume aunque no se pueda usar.
 */
function startActions(w: World, side: Side, input: PlayerInput, dtMs: number) {
  const p = w.players[side]
  const seen = w.lastPresses[side]
  const dribblePressed = input.dribble !== seen.dribble
  const stealPressed = input.steal !== seen.steal
  seen.dribble = input.dribble
  seen.steal = input.steal

  const hasBall = w.owner === side
  if (!hasBall || p.state === 'stunned') {
    p.charging = false
    p.charge = 0
  }
  if (p.state === 'stunned' || w.pauseMs > 0) return

  if (dribblePressed && hasBall && p.dribbleCd <= 0) {
    p.state = 'dribble'
    p.stateMs = DRIBBLE_MS
    p.dribbleCd = DRIBBLE_CD_MS
  }
  if (stealPressed && !hasBall && p.stealCd <= 0) {
    p.state = 'steal'
    p.stateMs = STEAL_MS
    p.stealCd = STEAL_CD_MS
  }

  if (hasBall) {
    if (input.shoot) {
      p.charging = true
      p.charge = Math.min(1, p.charge + dtMs / CHARGE_MS)
    } else if (p.charging) {
      kick(w, side, input)
    }
  }
}

/** El encare girado hacia (dx, dy), como mucho `maxDeg`. Vector unitario. */
function turnedFacing(p: { fx: number; fy: number }, dx: number, dy: number, maxDeg: number): Vec {
  const max = (maxDeg * Math.PI) / 180
  const a = Math.max(-max, Math.min(max, Math.atan2(p.fx * dy - p.fy * dx, p.fx * dx + p.fy * dy)))
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.fx * c - p.fy * s, y: p.fx * s + p.fy * c }
}

/**
 * Dirección del chute. Con `dir` (arrastre táctil): el encare girado hacia ella hasta
 * `AIM_TOUCH_MAX_DEG`. Si no, hacia el puntero hasta `AIM_MAX_DEG`; sin puntero, con el puntero
 * sobre el jugador o a 90° o más del encare, sale recto. Vector unitario.
 */
export function shotDir(p: { x: number; y: number; fx: number; fy: number }, aim: Vec | null, dir?: Vec | null): Vec {
  const straight = { x: p.fx, y: p.fy }
  if (dir && Math.hypot(dir.x, dir.y) > 1e-9) return turnedFacing(p, dir.x, dir.y, AIM_TOUCH_MAX_DEG)
  if (!aim) return straight
  const dx = aim.x - p.x
  const dy = aim.y - p.y
  const dot = dx * p.fx + dy * p.fy
  if (Math.hypot(dx, dy) < 1e-9 || dot <= 1e-9) return straight
  return turnedFacing(p, dx, dy, AIM_MAX_DEG)
}

function kick(w: World, side: Side, input: PlayerInput) {
  const p = w.players[side]
  const dir = shotDir(p, input.aim, input.aimDir)
  // Efecto: cuánto se mueve de lado respecto al tiro.
  const spin = clamp((dir.x * p.vy - dir.y * p.vx) / PLAYER_SPEED, -1, 1)
  if (Math.abs(spin) >= SPIN_MIN) w.ball.spin = spin
  else delete w.ball.spin
  const speed = SHOT_MIN + (SHOT_MAX - SHOT_MIN) * p.charge
  w.ball.vx = dir.x * speed + p.vx
  w.ball.vy = dir.y * speed + p.vy
  w.owner = null
  w.noTouch[side] = NO_TOUCH_MS
  p.charge = 0
  p.charging = false
  endDribble(p)
}

/** Un regate no sobrevive a la posesión: sin balón no se corre a velocidad de regate. */
function endDribble(p: Player) {
  if (p.state === 'dribble') {
    p.state = 'free'
    p.stateMs = 0
  }
}

/** Robos en curso: quita el balón al poseedor, o descoloca al defensor si éste regatea. */
function resolveSteals(w: World) {
  if (!w.owner) return
  const holder = w.owner
  const def = other(holder)
  const d = w.players[def]
  if (d.state !== 'steal') return
  const h = w.players[holder]
  if (Math.hypot(d.x - h.x, d.y - h.y) >= 2 * PLAYER_R + STEAL_REACH) return
  if (h.state === 'dribble') {
    d.state = 'stunned'
    d.stateMs = STUN_MS
    d.vx = 0
    d.vy = 0
    return
  }
  w.owner = def
  w.noTouch[holder] = NO_TOUCH_MS
  d.state = 'free'
  d.stateMs = 0
  h.charging = false
  h.charge = 0
}

/**
 * Opciones de `step`. `local`: solo se simula ese lado (lo usa el controlador en red, donde
 * cada navegador es autoritativo de lo suyo): el otro jugador y su portero quedan como vienen
 * (los pone la red), el otro no toma el balón suelto, al separarse solo se mueve el local y no
 * se resuelven robos (los decide la víctima por la red).
 */
export type StepOptions = { local?: Side }

export function step(
  w: World,
  inputs: Record<Side, PlayerInput>,
  dt: number,
  opts: StepOptions = {},
): { world: World; goal: Side | null } {
  const next = cloneWorld(w)
  if (next.over || !(dt > 0)) return { world: next, goal: null }
  next.tick++

  const local = opts.local
  const sim: Side[] = local ? [local] : SIDES
  const dtMs = dt * 1000
  for (const s of sim) {
    tickTimers(next.players[s], dtMs)
    startActions(next, s, inputs[s], dtMs)
  }
  for (const s of sim) {
    const p = next.players[s]
    if (p.state === 'stunned') {
      p.vx = 0
      p.vy = 0
    } else if (p.state === 'dribble') {
      const dir = { ...inputs[s], mx: p.fx, my: p.fy }
      next.players[s] = movePlayer(p, dir, dt, next.owner === s, DRIBBLE_SPEED)
    } else {
      next.players[s] = movePlayer(p, inputs[s], dt, next.owner === s)
    }
  }
  if (local) pushApart(next.players[local], next.players[other(local)], true)
  else pushApart(next.players.host, next.players.guest)
  pushOutOfKeepers(next)

  if (next.pauseMs > 0) {
    next.pauseMs = Math.max(0, next.pauseMs - dt * 1000)
    return { world: next, goal: null }
  }

  for (const s of SIDES) next.noTouch[s] = Math.max(0, next.noTouch[s] - dtMs)
  if (!local) resolveSteals(next)

  // Porteros: siguen al balón con su retraso de reacción.
  const lvl = KEEPER_LEVELS[next.keeperLevel]
  for (const s of sim) {
    next.keepers[s] = stepKeeper(next.keepers[s], keeperTarget(next, s, next.keeperLevel), lvl.speed, dt)
  }
  pushOutOfKeepers(next)

  let scorer: Side | null = null
  if (next.owner) {
    carryBall(next, next.owner)
    collideWalls(next.ball)
    if (!releaseAtKeeper(next)) scorer = goalScorer(next.ball)
  }
  if (!next.owner && !scorer) {
    const h = dt / SUBSTEPS
    const friction = BALL_FRICTION_PER_S ** h
    const obstacles = keeperObstacles(next)
    limitSpeed(next.ball, BALL_MAX_SPEED)
    for (let i = 0; i < SUBSTEPS && !scorer; i++) {
      substep(next.ball, h, friction, obstacles)
      scorer = goalScorer(next.ball)
    }
    if (!scorer) {
      // Posesión: toca el balón suelto el que no esté en `noTouch`; si son los dos, el más cercano.
      let best: Side | null = null
      let bestD = Infinity
      for (const s of sim) {
        const p = next.players[s]
        const d = Math.hypot(next.ball.x - p.x, next.ball.y - p.y)
        if (next.noTouch[s] <= 0 && p.state !== 'stunned' && d < PLAYER_R + BALL_R && d < bestD) {
          best = s
          bestD = d
        }
      }
      if (best) {
        next.owner = best
        carryBall(next, best)
        collideWalls(next.ball)
        releaseAtKeeper(next)
      }
    }
  }

  // Historial para el retraso del portero (se guarda al final del paso).
  next.ballHist.push({ ...next.ball })
  if (next.ballHist.length > BALL_HIST_MAX) next.ballHist.shift()

  if (scorer) {
    next.score[scorer]++
    if (next.golden) next.over = scorer
    const fresh = startPositions()
    next.ball = fresh.ball
    next.owner = null
    next.noTouch = { host: 0, guest: 0 }
    next.players = fresh.players
    next.keepers = fresh.keepers
    next.ballHist = []
    next.pauseMs = GOAL_PAUSE_MS
    next.kickoff = other(scorer)
    return { world: next, goal: scorer }
  }

  next.clockMs = Math.max(0, next.clockMs - dt * 1000)
  if (next.clockMs <= 0 && !next.golden) {
    if (next.score.host !== next.score.guest) {
      next.over = next.score.host > next.score.guest ? 'host' : 'guest'
    } else {
      next.golden = true
    }
  }
  return { world: next, goal: null }
}
