import { COURT_H, COURT_W, DUNK_DIST, LAYUP_DIST, RIM, SHOT_FULL_MS, matchMs } from './config'
import type { Ball, Player, ShotInFlight, ShotKind, ShotTiming, Side } from './types'

/** Lo que viaja de un jugador: su estado completo. `meterMs` va de 0 a SHOT_FULL_MS. */
export type WirePlayer = Pick<
  Player,
  'x' | 'y' | 'vx' | 'vy' | 'fx' | 'fy' | 'state' | 'stateMs' | 'meterMs' | 'dribbleCd' | 'stealCd'
>

/** Parte del st que solo manda el anfitrión: es la autoridad del marcador, del reloj y del final. */
export type HostPart = {
  /** Distinto en cada arranque del anfitrión: si cambia, el anfitrión ha recargado. */
  epoch: string
  score: Record<Side, number>
  /** Tiempo que queda (ms). */
  clock: number
  golden: boolean
  /** Pausa en curso del anfitrión (ms); informativa. */
  pause: number
  over: Side | null
}

/**
 * Canasta que ha visto el invitado (siendo dueño del balón, es decir, el tirador) y el
 * anfitrión aún no ha sumado. `n`: número del aviso (no se cuenta dos veces); `poss`: el hseq
 * del saque que siguió a la canasta; el anfitrión cuenta como mucho una canasta por posesión.
 */
export type BasketNote = { n: number; by: Side; points: 2 | 3; poss: number }

/**
 * Estado de un lado, cada pocos ticks (y en el acto tras un traspaso, un toque, un robo, un
 * tiro o una canasta propia). `hseq` cuenta los cambios de dueño del balón y `own` dice de
 * quién es tras el último: gana el st con mayor `hseq`. `b` (el balón) va si quien lo manda es
 * su dueño o repite un traspaso; `hold`: lo tiene `own` (también durante el vuelo de su tiro);
 * `lt`/`mc`: último toque y obligación de sacar del mundo del dueño; `shot`: su tiro en el aire.
 * `ko`: hseq del último saque tras una canasta (si `ko === hseq`, el saque está en curso).
 */
export type StMsg = {
  t: 'st'
  seq: number
  pl: WirePlayer
  hseq: number
  own: Side
  ko: number
  b?: Ball
  hold?: boolean
  /** Al repetir un traspaso: ms desde que se cedió `b`. */
  age?: number
  lt?: Side | null
  mc?: Side | null
  shot?: ShotInFlight
  g?: BasketNote
  /** Último descolocado que mandé (`stun.n`), repetido unos instantes por si se perdió. */
  stun?: number
} & Partial<HostPart>

export type ResumeMsg = { t: 'resume'; score: Record<Side, number>; clockMs: number; golden: boolean }

/** Mensajes del baloncesto. Las coordenadas son las del mundo (iguales para los dos). */
export type BcMsg =
  | StMsg
  /** Toqué el balón suelto del que el otro es dueño (con su `hseq`): pido el traspaso. */
  | { t: 'grab'; hseq: number }
  /** Intento de robo al que lleva el balón; se repite mientras dura. `n`: número del intento. */
  | { t: 'steal'; n: number }
  /** Tu robo falló contra mi crossover: quedas descolocado. `n`: contador creciente. */
  | { t: 'stun'; n: number }
  /** Te he taponado en mi vista: `n` = número del tiro, o -1 si aún cargabas; `hseq` el que yo veía. */
  | { t: 'block'; n: number; hseq: number }
  | { t: 'hi'; ts: number }
  | { t: 'ho'; ts: number }
  /** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con este marcador y reloj. */
  | ResumeMsg

type Obj = Record<string, unknown>

export const MAX_POINTS = 99
/** Duración posible del vuelo de un tiro (ms). */
export const SHOT_T_MIN = 300
export const SHOT_T_MAX = 2000
const STATES: readonly Player['state'][] = ['free', 'dribble', 'steal', 'stunned', 'shooting', 'fake']
const KINDS: readonly ShotKind[] = ['jump', 'layup', 'dunk']
const TIMINGS: readonly ShotTiming[] = ['veryEarly', 'early', 'green', 'late', 'veryLate']
const EPOCH_MAX = 32
/** Margen de lo posible en un tiro: cuánto fuera de la pista, y cuánto más lejos del aro un mate o una bandeja. */
const COURT_SLACK = 100
const DRIVE_SLACK = 100
const DRIVE_MAX: Partial<Record<ShotKind, number>> = { dunk: DUNK_DIST + DRIVE_SLACK, layup: LAYUP_DIST + DRIVE_SLACK }

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nonNeg = (x: unknown): x is number => num(x) && x >= 0
const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const sideOk = (x: unknown): x is Side => x === 'host' || x === 'guest'
const sideOrNull = (x: unknown): x is Side | null => x === null || sideOk(x)
const pointsOk = (x: unknown): x is 2 | 3 => x === 2 || x === 3
const pointsCount = (x: unknown): number | null =>
  Number.isInteger(x) && (x as number) >= 0 && (x as number) <= MAX_POINTS ? (x as number) : null
const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

function parseBall(x: unknown): Ball | null {
  return isObj(x) && num(x.x) && num(x.y) && num(x.z) && num(x.vx) && num(x.vy) && num(x.vz)
    ? { x: x.x, y: x.y, z: x.z, vx: x.vx, vy: x.vy, vz: x.vz }
    : null
}

function parseShot(x: unknown): ShotInFlight | null {
  if (!isObj(x) || !isObj(x.from)) return null
  const { n, by, points, make, t, T, seed } = x
  const { x: fx, y: fy } = x.from
  if (!seqOk(n) || !sideOk(by) || !pointsOk(points) || typeof make !== 'boolean') return null
  if (!num(fx) || !num(fy) || !nonNeg(t) || !num(T) || T < SHOT_T_MIN || T > SHOT_T_MAX || t > T) return null
  if (fx < -COURT_SLACK || fx > COURT_W + COURT_SLACK || fy < -COURT_SLACK || fy > COURT_H + COURT_SLACK) return null
  if (!Number.isInteger(seed) || (seed as number) < 0 || (seed as number) >= 2 ** 32) return null
  const out: ShotInFlight = { n, by, points, make, from: { x: fx, y: fy }, t, T, seed: seed as number }
  // Opcionales: si faltan, se usa el valor neutro (kind = 'jump', sin rótulo).
  const { kind, timing, contest } = x
  if (kind !== undefined) {
    if (!KINDS.includes(kind as ShotKind)) return null
    const max = DRIVE_MAX[kind as ShotKind]
    if (max !== undefined && Math.hypot(RIM.x - fx, RIM.y - fy) > max) return null
    out.kind = kind as ShotKind
  }
  if (timing !== undefined) {
    if (!TIMINGS.includes(timing as ShotTiming)) return null
    out.timing = timing as ShotTiming
  }
  if (contest !== undefined) {
    if (!nonNeg(contest) || contest > 1) return null
    out.contest = contest
  }
  return out
}

function parsePlayer(x: unknown): WirePlayer | null {
  if (!isObj(x)) return null
  const { x: px, y, vx, vy, fx, fy, state, stateMs, meterMs, dribbleCd, stealCd } = x
  if (!num(px) || !num(y) || !num(vx) || !num(vy) || !num(fx) || !num(fy)) return null
  if (!STATES.includes(state as Player['state'])) return null
  if (!nonNeg(stateMs) || !nonNeg(dribbleCd) || !nonNeg(stealCd) || !nonNeg(meterMs)) return null
  // El medidor se acota: una página con la versión antigua llega hasta 1199.
  return { x: px, y, vx, vy, fx, fy, state: state as Player['state'], stateMs, meterMs: Math.min(meterMs, SHOT_FULL_MS), dribbleCd, stealCd }
}

export function parseScore(x: unknown): Record<Side, number> | null {
  if (!isObj(x)) return null
  const host = pointsCount(x.host)
  const guest = pointsCount(x.guest)
  return host === null || guest === null ? null : { host, guest }
}

/**
 * Marcador, reloj y canasta de oro posibles: puntos 0–99, reloj entero en [0, matchMs()] y
 * canasta de oro solo con empate y el reloj a 0.
 */
export function matchStateOk(score: Record<Side, number>, clockMs: unknown, golden: unknown): boolean {
  if (!Number.isInteger(clockMs) || (clockMs as number) < 0 || (clockMs as number) > matchMs()) return false
  if (typeof golden !== 'boolean') return false
  return !golden || (score.host === score.guest && clockMs === 0)
}

function parseSt(x: Obj): StMsg | null {
  const pl = parsePlayer(x.pl)
  if (!pl || !seqOk(x.seq) || !seqOk(x.hseq) || !sideOk(x.own) || !seqOk(x.ko) || x.ko > x.hseq) return null
  const out: StMsg = { t: 'st', seq: x.seq, pl, hseq: x.hseq, own: x.own, ko: x.ko }
  if (x.b !== undefined) {
    const b = parseBall(x.b)
    if (!b) return null
    out.b = b
  }
  // Lo que acompaña al balón no va sin él.
  for (const k of ['hold', 'age', 'lt', 'mc', 'shot'] as const) if (x[k] !== undefined && !out.b) return null
  if (x.hold !== undefined) {
    if (typeof x.hold !== 'boolean') return null
    out.hold = x.hold
  }
  if (x.age !== undefined) {
    if (!seqOk(x.age)) return null
    out.age = x.age
  }
  if (x.lt !== undefined) {
    if (!sideOrNull(x.lt)) return null
    out.lt = x.lt
  }
  if (x.mc !== undefined) {
    if (!sideOrNull(x.mc)) return null
    out.mc = x.mc
  }
  if (x.shot !== undefined) {
    const shot = parseShot(x.shot)
    if (!shot) return null
    out.shot = shot
  }
  if (x.g !== undefined) {
    if (!isObj(x.g) || !seqOk(x.g.n) || !sideOk(x.g.by) || !pointsOk(x.g.points) || !seqOk(x.g.poss)) return null
    out.g = { n: x.g.n, by: x.g.by, points: x.g.points, poss: x.g.poss }
  }
  if (x.stun !== undefined) {
    if (!seqOk(x.stun)) return null
    out.stun = x.stun
  }
  if (x.epoch !== undefined) {
    const score = parseScore(x.score)
    const over = sideOrNull(x.over) ? x.over : undefined
    if (!epochOk(x.epoch) || !score || !nonNeg(x.clock) || typeof x.golden !== 'boolean' || !nonNeg(x.pause) || over === undefined) {
      return null
    }
    Object.assign(out, { epoch: x.epoch, score, clock: x.clock, golden: x.golden, pause: x.pause, over })
  }
  return out
}

/** Valida la forma y que todos los números sean finitos y posibles. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): BcMsg | null {
  if (!isObj(x)) return null
  switch (x.t) {
    case 'st':
      return parseSt(x)
    case 'grab':
      return seqOk(x.hseq) ? { t: 'grab', hseq: x.hseq } : null
    case 'steal':
      return seqOk(x.n) ? { t: 'steal', n: x.n } : null
    case 'stun':
      return seqOk(x.n) ? { t: 'stun', n: x.n } : null
    case 'block':
      return (x.n === -1 || seqOk(x.n)) && seqOk(x.hseq) ? { t: 'block', n: x.n as number, hseq: x.hseq } : null
    case 'hi':
    case 'ho':
      return num(x.ts) ? { t: x.t, ts: x.ts } : null
    case 'resume': {
      const score = parseScore(x.score)
      if (!score || !matchStateOk(score, x.clockMs, x.golden)) return null
      return { t: 'resume', score, clockMs: x.clockMs as number, golden: x.golden as boolean }
    }
    default:
      return null
  }
}

const r1 = (v: number) => Math.round(v * 10) / 10
const r3 = (v: number) => Math.round(v * 1000) / 1000
const wireBall = (b: Ball) => ({ x: r1(b.x), y: r1(b.y), z: r1(b.z), vx: r1(b.vx), vy: r1(b.vy), vz: r1(b.vz) })

/** Forma en la red de un st: coordenadas y tiempos a 1 decimal, sin los campos que no van. */
export function stWire(s: Omit<StMsg, 't'>): Record<string, unknown> {
  const p = s.pl
  const out: Record<string, unknown> = {
    t: 'st',
    seq: s.seq,
    pl: {
      x: r1(p.x),
      y: r1(p.y),
      vx: r1(p.vx),
      vy: r1(p.vy),
      fx: r3(p.fx),
      fy: r3(p.fy),
      state: p.state,
      stateMs: Math.round(p.stateMs),
      meterMs: Math.round(Math.min(p.meterMs, SHOT_FULL_MS)),
      dribbleCd: Math.round(p.dribbleCd),
      stealCd: Math.round(p.stealCd),
    },
    hseq: s.hseq,
    own: s.own,
    ko: s.ko,
  }
  if (s.b) {
    out.b = wireBall(s.b)
    if (s.hold !== undefined) out.hold = s.hold
    if (s.age !== undefined) out.age = Math.max(0, Math.round(s.age))
    if (s.lt !== undefined) out.lt = s.lt
    if (s.mc !== undefined) out.mc = s.mc
    if (s.shot) {
      const sh = s.shot
      out.shot = {
        n: sh.n, by: sh.by, points: sh.points, make: sh.make, from: { x: r1(sh.from.x), y: r1(sh.from.y) }, t: r1(sh.t), T: r1(sh.T), seed: sh.seed,
        ...(sh.kind ? { kind: sh.kind } : {}),
        ...(sh.timing ? { timing: sh.timing } : {}),
        ...(sh.contest !== undefined ? { contest: r3(sh.contest) } : {}),
      }
    }
  }
  if (s.g) out.g = { n: s.g.n, by: s.g.by, points: s.g.points, poss: s.g.poss }
  if (s.stun !== undefined) out.stun = s.stun
  if (s.epoch !== undefined && s.score && s.clock !== undefined && s.golden !== undefined && s.pause !== undefined && s.over !== undefined) {
    Object.assign(out, {
      epoch: s.epoch,
      score: { host: s.score.host, guest: s.score.guest },
      clock: Math.round(s.clock),
      golden: s.golden,
      pause: Math.round(s.pause),
      over: s.over,
    })
  }
  return out
}
