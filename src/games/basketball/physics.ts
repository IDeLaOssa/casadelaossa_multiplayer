import {
  BALL_FRICTION_PER_S,
  BALL_MAX_SPEED,
  BALL_R,
  BOARD_X,
  BOARD_Y0,
  BOARD_Y1,
  BOUNCE_AMP,
  BOUNCE_HZ,
  CARRY_TURN_RATE,
  COURT_H,
  COURT_W,
  DRIBBLE_CD_MS,
  DRIBBLE_MS,
  DRIBBLE_SPEED,
  FAKE_CD_MS,
  FAKE_MS,
  FAKE_STATE_MS,
  NO_TOUCH_MS,
  PLAYER_ACCEL,
  PLAYER_R,
  PLAYER_SPEED,
  PLAYER_SPEED_BALL,
  SHOT_FULL_MS,
  SHOT_MOVE_SPEED,
  START_PAUSE_MS,
  STEAL_CD_MS,
  STEAL_MS,
  STEAL_REACH,
  STUN_MS,
  SUBSTEPS,
  TICK_HZ,
  WALL_E,
  matchMs,
} from './config'
import { BLOCK_REACH, advanceShot, blockShot, blockWindow, driveKind, releaseDrive, releaseShot, shotSeed } from './shot'
import { CARRY_DIST, checkPositions, cloneWorld, isThree } from './world'
import type { Ball, Player, PlayerInput, Side, World } from './types'

export { CARRY_DIST, checkReset, cloneWorld, isThree, newPlayer } from './world'
export type { Ball, Body, Player, PlayerInput, ShotInFlight, Side, Vec, World } from './types'

const SIDES: Side[] = ['host', 'guest']
const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const fin = (v: number) => (Number.isFinite(v) ? v : 0)

export function initialWorld(): World {
  return {
    tick: 0,
    ...checkPositions('host'),
    owner: 'host',
    lastTouch: 'host',
    mustClear: null,
    score: { host: 0, guest: 0 },
    clockMs: matchMs(),
    golden: false,
    pauseMs: START_PAUSE_MS,
    over: null,
    shot: null,
    shots: 0,
    shootHeld: { host: false, guest: false },
    noTouch: { host: 0, guest: 0 },
    lastPresses: { host: { dribble: 0, steal: 0 }, guest: { dribble: 0, steal: 0 } },
  }
}

/**
 * El balón cambia de manos hacia `newOwner` (muta `w`). Regla de sacar:
 * - 'steal' / 'block': si `newOwner` defendía (el balón era del rival o lo había tirado el rival), debe sacar.
 * - 'rebound': debe sacar si lo último en tocarlo (el tirador) era el rival; rebote ofensivo no cambia nada.
 * - 'check': saque tras canasta, sin obligación.
 */
export function onPossessionChange(
  w: World,
  newOwner: Side,
  cause: 'steal' | 'block' | 'rebound' | 'check',
): void {
  if (cause === 'steal' || cause === 'block') {
    if ((w.owner ?? w.lastTouch) === other(newOwner)) w.mustClear = newOwner
  } else if (cause === 'rebound') {
    if (w.lastTouch !== null && w.lastTouch !== newOwner) w.mustClear = newOwner
  } else {
    w.mustClear = null
  }
  w.owner = newOwner
  w.lastTouch = newOwner
}

/** ¿Puede `side` empezar a cargar un tiro? Con el balón y sin obligación de sacar. Lo usa la Task 3. */
export function canShoot(w: World, side: Side): boolean {
  return w.owner === side && w.mustClear !== side
}

/** Movimiento de un jugador (aceleración, límites de la pista); sin balón ni choques. */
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
  let dvx = mx * max - n.vx
  let dvy = my * max - n.vy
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
  keepInCourt(n)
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

function keepInCourt(p: Player) {
  if (p.x < PLAYER_R) {
    p.x = PLAYER_R
    if (p.vx < 0) p.vx = 0
  } else if (p.x > COURT_W - PLAYER_R) {
    p.x = COURT_W - PLAYER_R
    if (p.vx > 0) p.vx = 0
  }
  if (p.y < PLAYER_R) {
    p.y = PLAYER_R
    if (p.vy < 0) p.vy = 0
  } else if (p.y > COURT_H - PLAYER_R) {
    p.y = COURT_H - PLAYER_R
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
  keepInCourt(a)
  keepInCourt(b)
}

function limitSpeed(b: Ball, max: number) {
  const s = Math.hypot(b.vx, b.vy)
  if (s > max) {
    b.vx = (b.vx / s) * max
    b.vy = (b.vy / s) * max
  }
}

/** Paredes de la pista y tablero (segmento vertical en BOARD_X) para el balón suelto. */
function collideWalls(p: Ball) {
  if (p.x < BALL_R) {
    p.x = BALL_R
    if (p.vx < 0) p.vx = -p.vx * WALL_E
  } else if (p.x > COURT_W - BALL_R) {
    p.x = COURT_W - BALL_R
    if (p.vx > 0) p.vx = -p.vx * WALL_E
  }
  if (p.y < BALL_R) {
    p.y = BALL_R
    if (p.vy < 0) p.vy = -p.vy * WALL_E
  } else if (p.y > COURT_H - BALL_R) {
    p.y = COURT_H - BALL_R
    if (p.vy > 0) p.vy = -p.vy * WALL_E
  }
  if (p.y >= BOARD_Y0 && p.y <= BOARD_Y1) {
    if (p.x > BOARD_X - BALL_R && p.x <= BOARD_X) {
      p.x = BOARD_X - BALL_R
      if (p.vx > 0) p.vx = -p.vx * WALL_E
    } else if (p.x < BOARD_X + BALL_R && p.x > BOARD_X) {
      p.x = BOARD_X + BALL_R
      if (p.vx < 0) p.vx = -p.vx * WALL_E
    }
  }
}

/**
 * Balón suelto `dt` s: rozamiento, paredes y tablero (sin jugadores). Lo usa `step` y el
 * controlador para adelantar por la latencia el balón suelto del rival.
 */
export function driftBall(b: Ball, dt: number): Ball {
  const p = { ...b }
  const h = dt / SUBSTEPS
  const friction = BALL_FRICTION_PER_S ** h
  limitSpeed(p, BALL_MAX_SPEED)
  for (let i = 0; i < SUBSTEPS; i++) {
    p.x += p.vx * h
    p.y += p.vy * h
    p.vx *= friction
    p.vy *= friction
    collideWalls(p)
  }
  return p
}

/** Balón llevado: pegado delante del jugador; z bota entre 0 y BOUNCE_AMP (solo dibujo, depende del tick). */
function carryBall(w: World, side: Side) {
  const p = w.players[side]
  w.ball.x = p.x + p.fx * CARRY_DIST
  w.ball.y = p.y + p.fy * CARRY_DIST
  w.ball.vx = p.vx
  w.ball.vy = p.vy
  w.ball.z = (BOUNCE_AMP / 2) * (1 - Math.cos((2 * Math.PI * BOUNCE_HZ * w.tick) / TICK_HZ))
  w.ball.vz = 0
}

/** Cuenta atrás de los temporizadores de un jugador (estado, recargas). */
function tickTimers(p: Player, dtMs: number) {
  p.dribbleCd = Math.max(0, p.dribbleCd - dtMs)
  p.stealCd = Math.max(0, p.stealCd - dtMs)
  p.fakeCd = Math.max(0, (p.fakeCd ?? 0) - dtMs)
  if (p.state !== 'free' && p.state !== 'shooting') {
    p.stateMs = Math.max(0, p.stateMs - dtMs)
    if (p.stateMs <= 0) p.state = 'free'
  }
}

/**
 * Pulsaciones (crossover, robo) de `side`, antes de moverlo. Una pulsación nueva es un
 * contador distinto al último visto; se consume aunque no se pueda usar. El tiro (`shoot`)
 * se gestiona aparte en `updateShooting`.
 */
function startActions(w: World, side: Side, input: PlayerInput) {
  const p = w.players[side]
  const seen = w.lastPresses[side]
  const dribblePressed = input.dribble !== seen.dribble
  const stealPressed = input.steal !== seen.steal
  seen.dribble = input.dribble
  seen.steal = input.steal

  const hasBall = w.owner === side
  if (p.state === 'stunned' || w.pauseMs > 0) return

  if (dribblePressed && hasBall && !w.shot && p.dribbleCd <= 0 && p.state !== 'fake') {
    p.state = 'dribble'
    p.stateMs = DRIBBLE_MS
    p.dribbleCd = DRIBBLE_CD_MS
  }
  if (stealPressed && !hasBall && p.stealCd <= 0) {
    p.state = 'steal'
    p.stateMs = STEAL_MS
    p.stealCd = STEAL_CD_MS
  }
}

/** Un crossover no sobrevive a la posesión. */
function endDribble(p: Player) {
  if (p.state === 'dribble') {
    p.state = 'free'
    p.stateMs = 0
  }
}

/** Robos en curso: quita el balón al poseedor, o descoloca al defensor si éste hace crossover o finta. */
function resolveSteals(w: World) {
  if (!w.owner) return
  const holder = w.owner
  const def = other(holder)
  const d = w.players[def]
  if (d.state !== 'steal') return
  const h = w.players[holder]
  if (Math.hypot(d.x - h.x, d.y - h.y) >= 2 * PLAYER_R + STEAL_REACH) return
  if (h.state === 'dribble' || h.state === 'fake') {
    d.state = 'stunned'
    d.stateMs = STUN_MS
    d.vx = 0
    d.vy = 0
    return
  }
  onPossessionChange(w, def, 'steal')
  w.noTouch[holder] = NO_TOUCH_MS
  d.state = 'free'
  d.stateMs = 0
  endDribble(h)
}

/** Se cumple la obligación de sacar cuando el jugador con el balón está fuera de la línea de 3. */
function clearMustClear(w: World) {
  if (w.mustClear && w.owner === w.mustClear && isThree(w.players[w.mustClear])) w.mustClear = null
}

/**
 * Hechos que `step` comunica a quien lo llama (el controlador). `block`: `by` taponó el tiro
 * `n` del rival (o su carga, con `n = -1`).
 */
export type StepEvent =
  | { type: 'basket'; by: Side; points: 2 | 3; n: number }
  | { type: 'block'; by: Side; n: number }

export type StepOptions = {
  local?: Side
  /**
   * Salida: `step` añade aquí los hechos del tick (`basket` cuando un tiro termina en canasta,
   * `block` cuando un tapón anula un tiro o una carga). El controlador la usa como el del
   * fútbol usa `goal`; `n` sirve para no contar dos veces el mismo tiro.
   */
  events?: StepEvent[]
  /**
   * Tapón a un tiro en vuelo: además de `t ≤ blockWindow(tiro)`, solo si al tiro le quedan al
   * menos estos ms (el controlador pone latencia + margen, para que el aviso llegue al tirador
   * antes de que el balón entre: si no, el tapón se vería y luego se desharía).
   */
  blockMarginMs?: number
  /**
   * Con el reloj en 0, no terminar aún (ni pasar a canasta de oro). El anfitrión lo usa unos ms
   * tras la bocina, por si llega un tiro del invitado soltado antes del 0 (latencia). Mientras,
   * nadie puede soltar un tiro nuevo.
   */
  holdTimeUp?: boolean
}

/**
 * Tiro de `side` (muta `w`). Entrando al aro, pulsar `shoot` lanza en el acto una bandeja o un
 * mate. Si no, mantener lo deja quieto y acumula `meterMs` (ms de simulación); soltar lo lanza con
 * ese tiempo (antes de FAKE_MS es una finta) y a los SHOT_FULL_MS sale solo. `n` es `w.shots`
 * (contador por mundo) y `seed` = `shotSeed(tick, n)`, ambos deterministas: el controlador
 * transmite el tiro resultante para que los dos lados vean lo mismo, no recalcula nada.
 */
function updateShooting(w: World, side: Side, input: PlayerInput, dtMs: number): World {
  const p = w.players[side]
  const held = w.shootHeld[side]
  w.shootHeld[side] = input.shoot
  // Con el reloj en 0 (fuera de la canasta de oro) ya no sale ningún tiro.
  const can = !w.shot && w.pauseMs <= 0 && !(w.clockMs <= 0 && !w.golden) && canShoot(w, side)
  const fire = (release: (n: number, seed: number) => World): World => {
    const n = w.shots + 1
    const out = release(n, shotSeed(w.tick, n))
    out.shots = n
    return out
  }
  if (p.state === 'shooting') {
    if (can && input.shoot) {
      p.meterMs += dtMs
      // Medio tick de holgura: la suma de ms en coma flotante no llega exacta.
      if (p.meterMs < SHOT_FULL_MS - dtMs / 2) return w
      return fire((n, seed) => releaseShot(w, side, SHOT_FULL_MS, n, seed))
    }
    const ms = p.meterMs
    p.state = 'free'
    p.stateMs = 0
    p.meterMs = 0
    if (!can) return w // perdió el balón o se paró el juego: se cancela
    if (ms < FAKE_MS) {
      // Finta; con la finta en recarga el toque se queda en nada (nunca es un tiro).
      if ((p.fakeCd ?? 0) <= 0) {
        p.state = 'fake'
        p.stateMs = FAKE_STATE_MS
        p.fakeCd = FAKE_CD_MS
      }
      return w
    }
    return fire((n, seed) => releaseShot(w, side, ms, n, seed))
  }
  // Tirar exige una pulsación nueva (flanco): mantener pulsado al recuperar el balón o tras soltar no tira.
  if (can && input.shoot && !held && p.state === 'free') {
    const drive = driveKind(w, side)
    if (drive) return fire((n, seed) => releaseDrive(w, side, drive, n, seed))
    p.state = 'shooting'
    p.stateMs = 0
    p.meterMs = 0
    p.moving = Math.hypot(p.vx, p.vy) > SHOT_MOVE_SPEED
  }
  return w
}

/**
 * Avanza el mundo `dt` s. `local`: solo se simula ese lado (en red cada navegador es autoritativo
 * de lo suyo): el otro jugador queda como viene, no toma el balón suelto, al separarse solo se
 * mueve el local y no se resuelven robos (los decide la víctima por la red).
 */
export function step(
  w: World,
  inputs: Record<Side, PlayerInput>,
  dt: number,
  opts: StepOptions = {},
): World {
  const next = cloneWorld(w)
  if (next.over || !(dt > 0)) return next
  next.tick++

  const local = opts.local
  const sim: Side[] = local ? [local] : SIDES
  const dtMs = dt * 1000
  let cur = next
  for (const s of sim) {
    tickTimers(cur.players[s], dtMs)
    startActions(cur, s, inputs[s])
    cur = updateShooting(cur, s, inputs[s], dtMs)
  }
  return stepRest(cur, inputs, dt, sim, opts)
}

function stepRest(
  next: World,
  inputs: Record<Side, PlayerInput>,
  dt: number,
  sim: Side[],
  opts: StepOptions,
): World {
  const local = opts.local
  const dtMs = dt * 1000
  for (const s of sim) {
    const p = next.players[s]
    if (p.state === 'shooting' || p.state === 'fake' || p.state === 'stunned') {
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

  if (next.pauseMs > 0) {
    next.pauseMs = Math.max(0, next.pauseMs - dtMs)
    if (next.owner) carryBall(next, next.owner)
    clearMustClear(next)
    return next
  }

  for (const s of SIDES) next.noTouch[s] = Math.max(0, next.noTouch[s] - dtMs)

  if (!next.shot && next.owner) {
    // Tapón al que está cargando el tiro: Q de un defensor cerca (en vez de robo normal).
    const sh = next.owner
    const def = other(sh)
    const a = next.players[def]
    const b = next.players[sh]
    if (
      sim.includes(def) &&
      b.state === 'shooting' &&
      a.state === 'steal' &&
      Math.hypot(a.x - b.x, a.y - b.y) < BLOCK_REACH
    ) {
      a.state = 'free'
      a.stateMs = 0
      opts.events?.push({ type: 'block', by: def, n: -1 })
      return finishTick(blockShot(next, def), dtMs, opts)
    }
  }

  if (!local && !next.shot) resolveSteals(next)

  if (next.shot) {
    // Tiro en el aire: nadie toca el balón. Tapón: el que defiende lo decide en su simulación.
    const sh = next.shot
    const def = other(sh.by)
    const blockable = sh.t <= blockWindow(sh) && sh.t + (opts.blockMarginMs ?? 0) <= sh.T
    if (sim.includes(def) && blockable && next.players[def].state === 'steal') {
      const a = next.players[def]
      const b = next.players[sh.by]
      if (Math.hypot(a.x - b.x, a.y - b.y) < BLOCK_REACH) {
        a.state = 'free'
        a.stateMs = 0
        opts.events?.push({ type: 'block', by: def, n: sh.n })
        return finishTick(blockShot(next, def), dtMs, opts)
      }
    }
    const r = advanceShot(next, dt)
    if (r.basket) opts.events?.push({ type: 'basket', by: r.basket.by, points: r.basket.points, n: sh.n })
    return finishTick(r.world, dtMs, opts)
  }

  if (next.owner) {
    carryBall(next, next.owner)
    collideWalls(next.ball)
    clearMustClear(next)
  } else {
    next.ball = driftBall(next.ball, dt)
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
      onPossessionChange(next, best, 'rebound')
      carryBall(next, best)
      collideWalls(next.ball)
    }
  }

  return finishTick(next, dtMs, opts)
}

/**
 * Reloj y final por tiempo (no se decide con un tiro en el aire: se espera a que se resuelva;
 * ni con `holdTimeUp`: el reloj se queda en 0 sin terminar).
 */
function finishTick(next: World, dtMs: number, opts: StepOptions): World {
  if (next.over) return next
  next.clockMs = Math.max(0, next.clockMs - dtMs)
  if (next.clockMs <= 0 && !next.golden && !next.shot && !opts.holdTimeUp) {
    if (next.score.host !== next.score.guest) {
      next.over = next.score.host > next.score.guest ? 'host' : 'guest'
    } else {
      next.golden = true
    }
  }
  return next
}
