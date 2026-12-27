/**
 * «Sensación» del air hockey, puro y solo de dibujo: sucesos que se ven entre dos fotogramas
 * (igual en los dos navegadores, sin nada nuevo por la red), la estela del disco y el
 * desplazamiento del mazo táctil. No toca la simulación.
 */
import {
  GOAL_W,
  HARD_HIT_SPEED,
  PUCK_R,
  TABLE_H,
  TABLE_W,
  TOUCH_LIFT_PX,
  TOUCH_LIFT_RAMP_PX,
  TOUCH_LIFT_ZERO_PX,
  rallyLevel,
} from './config'
import type { Side, Vec, World } from './physics'

export type AhEvent =
  | { kind: 'goal'; by: Side; at: Vec }
  | { kind: 'faster' }
  | { kind: 'hit'; at: Vec }
  | { kind: 'band'; at: Vec }

const GOAL_L = (TABLE_W - GOAL_W) / 2
/** Rapidez mínima (u/s) hacia la banda para contar el rebote. */
const BAND_MIN_SPEED = 80
/** A esta distancia (u) de la banda como mucho se ve ya de vuelta el disco que ha rebotado. */
const BAND_NEAR = PUCK_R + 30
/** Un salto mayor (u) entre dos fotogramas es un saque o una recolocación. */
const JUMP = 150

export function tableEvents(prev: World | null, w: World): AhEvent[] {
  if (!prev) return []
  // Gol: un solo tanto más (varios a la vez es un marcador recuperado tras recargar).
  const host = w.score.host - prev.score.host
  const guest = w.score.guest - prev.score.guest
  if (host + guest === 1 && host >= 0 && guest >= 0) {
    const by: Side = host ? 'host' : 'guest'
    const x = Math.max(GOAL_L, Math.min(GOAL_L + GOAL_W, prev.puck.x))
    return [{ kind: 'goal', by, at: { x, y: by === 'host' ? 0 : TABLE_H } }]
  }
  const out: AhEvent[] = []
  const a = prev.puck
  const b = w.puck
  if (rallyLevel(w.rally) > rallyLevel(prev.rally)) out.push({ kind: 'faster' })
  if (w.rally > prev.rally) {
    // Ha habido un mazazo: el cambio de sentido es suyo, no de la banda.
    if (Math.hypot(b.vx, b.vy) >= HARD_HIT_SPEED) out.push({ kind: 'hit', at: { x: b.x, y: b.y } })
    return out
  }
  if (Math.hypot(b.x - a.x, b.y - a.y) > JUMP) return out
  const turned = (before: number, after: number) => before * after < 0 && Math.abs(before) >= BAND_MIN_SPEED
  if (turned(a.vx, b.vx)) {
    if (b.vx > 0 && b.x <= BAND_NEAR) out.push({ kind: 'band', at: { x: 0, y: b.y } })
    else if (b.vx < 0 && b.x >= TABLE_W - BAND_NEAR) out.push({ kind: 'band', at: { x: TABLE_W, y: b.y } })
  }
  if (turned(a.vy, b.vy)) {
    if (b.vy > 0 && b.y <= BAND_NEAR) out.push({ kind: 'band', at: { x: b.x, y: 0 } })
    else if (b.vy < 0 && b.y >= TABLE_H - BAND_NEAR) out.push({ kind: 'band', at: { x: b.x, y: TABLE_H } })
  }
  return out
}

// ---- estela ----

/** Cuánto pasado enseña la estela y con qué opacidad, por nivel del peloteo. */
export const trailStyle = (level: number) => ({ ms: 110 + 45 * level, alpha: 0.28 + 0.1 * level })

/** Separación (u) entre los círculos de la estela: sin huecos aunque el disco vuele. */
const TRAIL_STEP = 8
const TRAIL_KEEP_MS = 400

export type TrailDot = { x: number; y: number; r: number; alpha: number }

export function createTrail() {
  let samples: { x: number; y: number; at: number }[] = []
  return {
    push(p: Vec, now: number): void {
      const last = samples[samples.length - 1]
      if (last && Math.hypot(p.x - last.x, p.y - last.y) > JUMP) samples = []
      samples = samples.filter((s) => now - s.at <= TRAIL_KEEP_MS)
      samples.push({ x: p.x, y: p.y, at: now })
    },
    /** De la cola a la cabeza: cada vez más anchos y opacos. */
    points(now: number, level: number): TrailDot[] {
      const { ms, alpha } = trailStyle(level)
      const out: TrailDot[] = []
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1]
        const b = samples[i]
        const d = Math.hypot(b.x - a.x, b.y - a.y)
        const n = Math.ceil(d / TRAIL_STEP)
        for (let j = 0; j < n; j++) {
          const f = j / n
          const age = now - (a.at + (b.at - a.at) * f)
          if (age >= ms) continue
          const k = 1 - age / ms
          out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, r: PUCK_R * (0.35 + 0.55 * k), alpha: alpha * k })
        }
      }
      return out
    },
  }
}

// ---- mazo táctil ----

/**
 * Px que el mazo se adelanta al dedo (hacia arriba en pantalla) con el dedo a `fromBottom` px del
 * borde inferior de la mesa. Se reduce de forma continua hasta 0 para poder defender la línea
 * propia; como crece menos deprisa que la distancia, el mazo nunca retrocede al bajar el dedo.
 */
export const touchLift = (fromBottom: number) =>
  TOUCH_LIFT_PX * Math.max(0, Math.min(1, (fromBottom - TOUCH_LIFT_ZERO_PX) / TOUCH_LIFT_RAMP_PX))
