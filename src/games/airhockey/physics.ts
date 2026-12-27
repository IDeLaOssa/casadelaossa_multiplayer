import {
  CONTACT_GAP,
  FRICTION_PER_S,
  GOAL_PAUSE_MS,
  GOAL_W,
  HIT_BOOST_MIN_SPEED,
  HIT_MIN_SPEED,
  MALLET_E,
  MALLET_MAX_SPEED,
  MALLET_R,
  PUCK_R,
  RALLY_MAX,
  START_PAUSE_MS,
  SUBSTEPS,
  TABLE_H,
  TICK_HZ,
  TABLE_W,
  WALL_E,
  minHitSpeed,
  puckMaxSpeed,
  rallyLevel,
  winGoals,
} from './config'

export type Vec = { x: number; y: number }
export type Body = Vec & { vx: number; vy: number }
/** El anfitrión defiende la portería de abajo (y = TABLE_H) y el invitado la de arriba (y = 0). */
export type Side = 'host' | 'guest'
export type World = {
  puck: Body
  mallets: Record<Side, Body>
  score: Record<Side, number>
  pauseMs: number
  tick: number
  over: Side | null
  /** Golpes de mazo seguidos sin gol: fija el nivel de velocidad. Viaja con el disco. */
  rally: number
  /** El mazo de cada lado sigue pegado al disco desde su último golpe (no se cuenta dos veces). */
  contact: Record<Side, boolean>
}

const GOAL_L = (TABLE_W - GOAL_W) / 2
const GOAL_R = GOAL_L + GOAL_W
const POSTS: Vec[] = [
  { x: GOAL_L, y: 0 },
  { x: GOAL_R, y: 0 },
  { x: GOAL_L, y: TABLE_H },
  { x: GOAL_R, y: TABLE_H },
]
/** Distancia entre centros con el disco y un mazo tocándose. */
export const SUM_R = PUCK_R + MALLET_R
const SIDES: Side[] = ['host', 'guest']

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const body = (x: number, y: number): Body => ({ x, y, vx: 0, vy: 0 })

export function initialWorld(): World {
  return {
    puck: body(TABLE_W / 2, TABLE_H / 2),
    mallets: {
      host: body(TABLE_W / 2, TABLE_H - 0.15 * TABLE_H),
      guest: body(TABLE_W / 2, 0.15 * TABLE_H),
    },
    score: { host: 0, guest: 0 },
    pauseMs: START_PAUSE_MS,
    tick: 0,
    over: null,
    rally: 0,
    contact: { host: false, guest: false },
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function clampToHalf(side: Side, target: Vec): Vec {
  const x = clamp(target.x, MALLET_R, TABLE_W - MALLET_R)
  const mid = TABLE_H / 2
  const y =
    side === 'host'
      ? clamp(target.y, mid + MALLET_R, TABLE_H - MALLET_R)
      : clamp(target.y, MALLET_R, mid - MALLET_R)
  return { x, y }
}

function limitSpeed(b: Body, max: number) {
  const s = Math.hypot(b.vx, b.vy)
  if (s > max) {
    b.vx = (b.vx / s) * max
    b.vy = (b.vy / s) * max
  }
}

/** Empuja el disco fuera de un círculo de radio `r` centrado en `c` y refleja su velocidad relativa. */
function collideCircle(p: Body, c: Vec, cv: Vec, r: number, e: number) {
  let dx = p.x - c.x
  let dy = p.y - c.y
  let d = Math.hypot(dx, dy)
  if (d >= r) return
  if (d < 1e-9) {
    // Centros coincidentes: se usa la dirección de la velocidad relativa o, si no hay, hacia el centro de la mesa.
    const rx = p.vx - cv.x
    const ry = p.vy - cv.y
    const rl = Math.hypot(rx, ry)
    if (rl > 1e-9) {
      dx = rx / rl
      dy = ry / rl
    } else {
      dx = 0
      dy = p.y < TABLE_H / 2 ? 1 : -1
    }
    d = 1
  }
  const nx = dx / d
  const ny = dy / d
  p.x = c.x + nx * r
  p.y = c.y + ny * r
  const vn = (p.vx - cv.x) * nx + (p.vy - cv.y) * ny
  if (vn < 0) {
    p.vx -= (1 + e) * vn * nx
    p.vy -= (1 + e) * vn * ny
  }
}

function collideWalls(p: Body) {
  if (p.x < PUCK_R) {
    p.x = PUCK_R
    if (p.vx < 0) p.vx = -p.vx * WALL_E
  } else if (p.x > TABLE_W - PUCK_R) {
    p.x = TABLE_W - PUCK_R
    if (p.vx > 0) p.vx = -p.vx * WALL_E
  }
  // Las bandas de fondo solo existen fuera del hueco de la portería.
  if (p.x < GOAL_L || p.x > GOAL_R) {
    if (p.y < PUCK_R) {
      p.y = PUCK_R
      if (p.vy < 0) p.vy = -p.vy * WALL_E
    } else if (p.y > TABLE_H - PUCK_R) {
      p.y = TABLE_H - PUCK_R
      if (p.vy > 0) p.vy = -p.vy * WALL_E
    }
  }
}

const inTable = (v: Vec) =>
  v.x >= PUCK_R && v.x <= TABLE_W - PUCK_R && v.y >= PUCK_R && v.y <= TABLE_H - PUCK_R

/**
 * Si el disco sigue dentro de un mazo tras resolver contra las bandas (mazo contra banda)
 * o entre los dos mazos, salta al punto libre más cercano (a lo largo de una banda o
 * en la intersección de los dos mazos).
 */
function unsqueeze(p: Body, mallets: Body[]) {
  for (const m of mallets) {
    if (Math.hypot(p.x - m.x, p.y - m.y) >= SUM_R - 1e-6) continue
    const cands: Vec[] = []
    for (const x of [PUCK_R, TABLE_W - PUCK_R]) {
      const h2 = SUM_R * SUM_R - (m.x - x) ** 2
      if (h2 >= 0) for (const s of [-1, 1]) cands.push({ x, y: m.y + s * Math.sqrt(h2) })
    }
    for (const y of [PUCK_R, TABLE_H - PUCK_R]) {
      const h2 = SUM_R * SUM_R - (m.y - y) ** 2
      if (h2 >= 0) for (const s of [-1, 1]) cands.push({ x: m.x + s * Math.sqrt(h2), y })
    }
    // Disco apretado entre los dos mazos: puntos a SUM_R de ambos.
    for (const o of mallets) {
      if (o === m) continue
      const dx = o.x - m.x
      const dy = o.y - m.y
      const d = Math.hypot(dx, dy)
      if (d < 1e-9 || d > 2 * SUM_R) continue
      const hh = Math.sqrt(Math.max(0, SUM_R * SUM_R - (d / 2) ** 2))
      const mx = m.x + dx / 2
      const my = m.y + dy / 2
      for (const sg of [-1, 1]) cands.push({ x: mx - (sg * hh * dy) / d, y: my + (sg * hh * dx) / d })
    }
    let best: Vec | null = null
    let bestD = Infinity
    for (const c of cands) {
      if (!inTable(c)) continue
      if (mallets.some((o) => Math.hypot(c.x - o.x, c.y - o.y) < SUM_R - 1e-6)) continue
      const d = Math.hypot(c.x - p.x, c.y - p.y)
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    if (!best) continue
    p.x = best.x
    p.y = best.y
    // La velocidad no puede seguir yendo hacia el mazo.
    const nx = (p.x - m.x) / SUM_R
    const ny = (p.y - m.y) / SUM_R
    const vn = (p.vx - m.vx) * nx + (p.vy - m.vy) * ny
    if (vn < 0) {
      p.vx -= (1 + MALLET_E) * vn * nx
      p.vy -= (1 + MALLET_E) * vn * ny
    }
  }
}

/**
 * `sides`: si se pasa, los mazos se mueven en este paso (step) y el de cada lado se
 * detiene contra un disco que no cabe (aplastado contra una banda, una esquina o un
 * poste): retrocede hasta tocarlo, sin salir de su mitad. Así el disco no salta al
 * otro lado del mazo. Sin `sides` (drift), los mazos son obstáculos fijos.
 */
function resolvePuck(p: Body, mallets: Body[], maxSpeed: number, sides?: Side[]) {
  for (let i = 0; i < 3; i++) {
    for (const m of mallets) collideCircle(p, m, { x: m.vx, y: m.vy }, SUM_R, MALLET_E)
    for (const post of POSTS) collideCircle(p, post, { x: 0, y: 0 }, PUCK_R, WALL_E)
    collideWalls(p)
  }
  if (sides) mallets.forEach((m, k) => blockMallet(m, p, sides[k]))
  unsqueeze(p, mallets)
  limitSpeed(p, maxSpeed)
}

/**
 * Cuenta los golpes de este subpaso (antes de resolver el choque): un mazo que llega al disco
 * moviéndose hacia él, sin estar ya pegado desde el golpe anterior. Un disco que rebota en un
 * mazo parado no es un golpe. Devuelve si alguno ha sido un golpe de verdad (no un empujón
 * suave), que es lo que fuerza la velocidad mínima.
 */
function countHits(w: World, mallets: Body[]): boolean {
  let hard = false
  SIDES.forEach((side, k) => {
    const m = mallets[k]
    const dx = w.puck.x - m.x
    const dy = w.puck.y - m.y
    const d = Math.hypot(dx, dy)
    if (d >= SUM_R + CONTACT_GAP) w.contact[side] = false
    else if (d < SUM_R && d > 0 && !w.contact[side]) {
      const toward = (m.vx * dx + m.vy * dy) / d
      if (toward <= HIT_MIN_SPEED) return
      w.contact[side] = true
      w.rally = Math.min(RALLY_MAX, w.rally + 1)
      if (toward >= HIT_BOOST_MIN_SPEED) hard = true
    }
  })
  return hard
}

/** Tras un golpe de verdad, el disco sale al menos a `min` u/s, en la dirección que lleva. */
function boost(p: Body, min: number) {
  const s = Math.hypot(p.vx, p.vy)
  if (s > 1e-9 && s < min) {
    p.vx = (p.vx / s) * min
    p.vy = (p.vy / s) * min
  }
}

/** El mazo `m` (de `side`) que sigue dentro del disco retrocede, alejándose de él, hasta tocarlo. */
function blockMallet(m: Body, p: Vec, side: Side) {
  const dx = m.x - p.x
  const dy = m.y - p.y
  const d = Math.hypot(dx, dy)
  if (d >= SUM_R - 1e-6) return
  // Centros coincidentes: hacia atrás según su movimiento o, si no hay, hacia su portería.
  const l = d > 1e-9 ? d : Math.hypot(m.vx, m.vy)
  const nx = d > 1e-9 ? dx / l : l > 1e-9 ? -m.vx / l : 0
  const ny = d > 1e-9 ? dy / l : l > 1e-9 ? -m.vy / l : side === 'host' ? 1 : -1
  const c = clampToHalf(side, { x: p.x + nx * SUM_R, y: p.y + ny * SUM_R })
  m.x = c.x
  m.y = c.y
}

/** Centro de la mitad de `side`; si un mazo ocupa ese sitio, el punto libre más cercano en la mitad. */
function restingPuck(side: Side, mallets: Body[]): Body {
  const cy = side === 'host' ? 0.75 * TABLE_H : 0.25 * TABLE_H
  const free = (v: Vec) => mallets.every((m) => Math.hypot(v.x - m.x, v.y - m.y) >= SUM_R)
  for (let r = 0; r <= 200; r += 4) {
    for (let a = 0; a < (r === 0 ? 1 : 16); a++) {
      const ang = (a / 16) * 2 * Math.PI
      const v = { x: TABLE_W / 2 + r * Math.cos(ang), y: cy + r * Math.sin(ang) }
      if (inTable(v) && free(v)) return body(v.x, v.y)
    }
  }
  return body(TABLE_W / 2, cy)
}

/**
 * Avanza el disco `dt` s con bandas, postes, fricción y, si se pasan, unos mazos
 * quietos en su sitio (con su velocidad para el golpe); sin goles. Sirve para
 * estimar o adelantar un disco sin mover los mazos; si llega a una portería se
 * queda en la boca (el gol lo decide quien lo simula). `rally` fija la velocidad máxima;
 * aquí no se cuentan golpes (eso lo hace quien es dueño del disco).
 */
export function drift(b: Body, dt: number, mallets: Body[] = [], rally = 0): Body {
  const p = { ...b }
  const max = puckMaxSpeed(rallyLevel(rally))
  let left = dt
  while (left > 1e-9) {
    const d = Math.min(left, 1 / TICK_HZ)
    left -= d
    const h = d / SUBSTEPS
    const friction = FRICTION_PER_S ** h
    limitSpeed(p, max)
    for (let i = 0; i < SUBSTEPS; i++) {
      p.x += p.vx * h
      p.y += p.vy * h
      p.vx *= friction
      p.vy *= friction
      resolvePuck(p, mallets, max)
    }
  }
  p.y = clamp(p.y, -PUCK_R, TABLE_H + PUCK_R)
  return p
}

function cloneWorld(w: World): World {
  return {
    puck: { ...w.puck },
    mallets: { host: { ...w.mallets.host }, guest: { ...w.mallets.guest } },
    score: { ...w.score },
    pauseMs: w.pauseMs,
    tick: w.tick,
    over: w.over,
    rally: w.rally,
    contact: { ...w.contact },
  }
}

export function step(
  w: World,
  targets: Record<Side, Vec>,
  dt: number,
): { world: World; goal: Side | null } {
  const next = cloneWorld(w)
  if (next.over || !(dt > 0)) return { world: next, goal: null }
  next.tick++

  // Los mazos se acercan a su objetivo con la velocidad limitada.
  const from: Record<Side, Vec> = { host: { ...w.mallets.host }, guest: { ...w.mallets.guest } }
  for (const side of SIDES) {
    const m = next.mallets[side]
    const t = targets[side]
    const goalPos = Number.isFinite(t.x) && Number.isFinite(t.y) ? clampToHalf(side, t) : clampToHalf(side, m)
    let dx = goalPos.x - m.x
    let dy = goalPos.y - m.y
    const len = Math.hypot(dx, dy)
    const maxLen = MALLET_MAX_SPEED * dt
    if (len > maxLen) {
      dx = (dx / len) * maxLen
      dy = (dy / len) * maxLen
    }
    m.x += dx
    m.y += dy
    m.vx = dx / dt
    m.vy = dy / dt
  }

  if (next.pauseMs > 0) {
    next.pauseMs = Math.max(0, next.pauseMs - dt * 1000)
    return { world: next, goal: null }
  }

  const h = dt / SUBSTEPS
  const friction = FRICTION_PER_S ** h
  const p = next.puck
  limitSpeed(p, puckMaxSpeed(rallyLevel(next.rally)))
  // Cada subpaso, el mazo avanza la parte que le queda hacia su destino (lineal si nada
  // lo frena); si un disco aplastado lo detiene, sigue desde donde se quedó.
  const sub: Body[] = SIDES.map((side) => ({ ...from[side], vx: next.mallets[side].vx, vy: next.mallets[side].vy }))
  const dest = SIDES.map((side) => ({ x: next.mallets[side].x, y: next.mallets[side].y }))
  const settleMallets = () =>
    SIDES.forEach((side, k) => {
      const m = next.mallets[side]
      m.x = sub[k].x
      m.y = sub[k].y
      m.vx = (m.x - from[side].x) / dt
      m.vy = (m.y - from[side].y) / dt
      // Al retroceder ante un disco puede recorrer en el tick algo más de lo que anda: la
      // velocidad que se declara (la que usan los choques y las estadísticas) no pasa del tope.
      limitSpeed(m, MALLET_MAX_SPEED)
    })
  for (let i = 1; i <= SUBSTEPS; i++) {
    const left = SUBSTEPS - i + 1
    sub.forEach((m, k) => {
      m.x += (dest[k].x - m.x) / left
      m.y += (dest[k].y - m.y) / left
    })
    p.x += p.vx * h
    p.y += p.vy * h
    p.vx *= friction
    p.vy *= friction
    const hard = countHits(next, sub)
    const level = rallyLevel(next.rally)
    resolvePuck(p, sub, puckMaxSpeed(level), SIDES)
    if (hard) boost(p, minHitSpeed(level))

    const scorer: Side | null = p.y < -PUCK_R ? 'host' : p.y > TABLE_H + PUCK_R ? 'guest' : null
    if (scorer) {
      settleMallets()
      next.score[scorer]++
      next.puck = restingPuck(other(scorer), [next.mallets.host, next.mallets.guest])
      next.pauseMs = GOAL_PAUSE_MS
      next.rally = 0
      next.contact = { host: false, guest: false }
      if (next.score[scorer] >= winGoals()) next.over = scorer
      return { world: next, goal: scorer }
    }
  }
  settleMallets()
  return { world: next, goal: null }
}
