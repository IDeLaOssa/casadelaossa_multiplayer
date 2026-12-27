import { matchMs } from './config'
import type { Body, Player, Side } from './types'

/** Lo que viaja de un jugador: su estado completo salvo `charging` (se deduce de `charge`). */
export type WirePlayer = Pick<
  Player,
  'x' | 'y' | 'vx' | 'vy' | 'fx' | 'fy' | 'state' | 'stateMs' | 'charge' | 'dribbleCd' | 'stealCd'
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
 * Gol que ha visto el invitado (siendo dueño del balón) y el anfitrión aún no ha sumado. `ko`:
 * el hseq del saque que siguió a ese gol; el anfitrión cuenta como mucho un gol por saque.
 */
export type GoalNote = { n: number; by: Side; ko: number }

/**
 * Estado de un lado, cada pocos ticks (y en el acto tras un traspaso, un toque, un robo o
 * un gol propio). `pl`: mi jugador; `kx`: x de mi portero. `hseq` cuenta los cambios de
 * autoridad del balón y `own` dice de quién es tras el último: gana el st con mayor `hseq`.
 * `b` (el balón) va si quien lo manda es su dueño o repite un traspaso; `hold`: lo lleva `own`.
 * `ko`: hseq del último saque tras un gol (si `ko === hseq`, el saque está en curso).
 */
export type StMsg = {
  t: 'st'
  seq: number
  pl: WirePlayer
  kx: number
  hseq: number
  own: Side
  ko: number
  b?: Body
  hold?: boolean
  /** Al repetir un traspaso: ms desde que se cedió `b`. */
  age?: number
  g?: GoalNote
  /** Último descolocado que mandé (`stun.n`), repetido unos instantes por si se perdió. */
  stun?: number
} & Partial<HostPart>

export type ResumeMsg = { t: 'resume'; score: Record<Side, number>; clockMs: number; golden: boolean }

/** Mensajes del fútbol sala. Las coordenadas son del mundo (las del anfitrión). */
export type FsMsg =
  | StMsg
  /** Toqué el balón suelto del que el otro es dueño (con su `hseq`): pido el traspaso. */
  | { t: 'grab'; hseq: number }
  /** Intento de robo al que lleva el balón; se repite mientras dura. `n`: número del intento. */
  | { t: 'steal'; n: number }
  /** Tu robo falló contra mi regate: quedas descolocado. `n`: contador creciente. */
  | { t: 'stun'; n: number }
  | { t: 'hi'; ts: number }
  | { t: 'ho'; ts: number }
  /** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con este marcador y reloj. */
  | ResumeMsg

type Obj = Record<string, unknown>

export const MAX_GOALS = 99
const STATES: readonly Player['state'][] = ['free', 'dribble', 'steal', 'stunned']
const EPOCH_MAX = 32

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nonNeg = (x: unknown): x is number => num(x) && x >= 0
const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const sideOk = (x: unknown): x is Side => x === 'host' || x === 'guest'
const goalsOk = (x: unknown): number | null =>
  Number.isInteger(x) && (x as number) >= 0 && (x as number) <= MAX_GOALS ? (x as number) : null
const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

/** `spin` es opcional (ausente = sin efecto); si viene, un número en [−1, 1]. */
function parseBody(x: unknown): Body | null {
  if (!isObj(x) || !num(x.x) || !num(x.y) || !num(x.vx) || !num(x.vy)) return null
  const b: Body = { x: x.x, y: x.y, vx: x.vx, vy: x.vy }
  if (x.spin === undefined) return b
  return num(x.spin) && Math.abs(x.spin) <= 1 ? { ...b, spin: x.spin } : null
}

function parsePlayer(x: unknown): WirePlayer | null {
  if (!isObj(x)) return null
  const { x: px, y, vx, vy, fx, fy, state, stateMs, charge, dribbleCd, stealCd } = x
  if (!num(px) || !num(y) || !num(vx) || !num(vy) || !num(fx) || !num(fy)) return null
  if (!STATES.includes(state as Player['state'])) return null
  if (!nonNeg(stateMs) || !nonNeg(dribbleCd) || !nonNeg(stealCd) || !nonNeg(charge) || charge > 1) return null
  return { x: px, y, vx, vy, fx, fy, state: state as Player['state'], stateMs, charge, dribbleCd, stealCd }
}

export function parseScore(x: unknown): Record<Side, number> | null {
  if (!isObj(x)) return null
  const host = goalsOk(x.host)
  const guest = goalsOk(x.guest)
  return host === null || guest === null ? null : { host, guest }
}

/**
 * Marcador, reloj y gol de oro posibles: goles 0–99, reloj entero en [0, matchMs()] y
 * gol de oro solo con empate y el reloj a 0.
 */
export function matchStateOk(score: Record<Side, number>, clockMs: unknown, golden: unknown): boolean {
  if (!Number.isInteger(clockMs) || (clockMs as number) < 0 || (clockMs as number) > matchMs()) return false
  if (typeof golden !== 'boolean') return false
  return !golden || (score.host === score.guest && clockMs === 0)
}

function parseSt(x: Obj): StMsg | null {
  const pl = parsePlayer(x.pl)
  if (!pl || !num(x.kx) || !seqOk(x.seq) || !seqOk(x.hseq) || !sideOk(x.own) || !seqOk(x.ko) || x.ko > x.hseq) return null
  const out: StMsg = { t: 'st', seq: x.seq, pl, kx: x.kx, hseq: x.hseq, own: x.own, ko: x.ko }
  if (x.b !== undefined) {
    const b = parseBody(x.b)
    if (!b) return null
    out.b = b
  }
  if (x.hold !== undefined) {
    if (typeof x.hold !== 'boolean' || !out.b) return null
    out.hold = x.hold
  }
  if (x.age !== undefined) {
    if (!seqOk(x.age) || !out.b) return null
    out.age = x.age
  }
  if (x.g !== undefined) {
    if (!isObj(x.g) || !seqOk(x.g.n) || !sideOk(x.g.by) || !seqOk(x.g.ko)) return null
    out.g = { n: x.g.n, by: x.g.by, ko: x.g.ko }
  }
  if (x.stun !== undefined) {
    if (!seqOk(x.stun)) return null
    out.stun = x.stun
  }
  if (x.epoch !== undefined) {
    const score = parseScore(x.score)
    const over = x.over === null || sideOk(x.over) ? x.over : undefined
    if (!epochOk(x.epoch) || !score || !nonNeg(x.clock) || typeof x.golden !== 'boolean' || !nonNeg(x.pause) || over === undefined) {
      return null
    }
    Object.assign(out, { epoch: x.epoch, score, clock: x.clock, golden: x.golden, pause: x.pause, over })
  }
  return out
}

/** Valida la forma y que todos los números sean finitos. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): FsMsg | null {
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
const wireBody = (b: Body) => ({ x: r1(b.x), y: r1(b.y), vx: r1(b.vx), vy: r1(b.vy), ...(b.spin ? { spin: r3(b.spin) } : {}) })

/** Forma en la red de un st: coordenadas y velocidades a 1 decimal, sin los campos que no van. */
export function stWire(s: Omit<StMsg, 't'>): Record<string, unknown> {
  const p = s.pl
  const out: Record<string, unknown> = {
    t: 'st',
    seq: s.seq,
    pl: {
      ...wireBody(p),
      fx: r3(p.fx),
      fy: r3(p.fy),
      state: p.state,
      stateMs: Math.round(p.stateMs),
      charge: r3(p.charge),
      dribbleCd: Math.round(p.dribbleCd),
      stealCd: Math.round(p.stealCd),
    },
    kx: r1(s.kx),
    hseq: s.hseq,
    own: s.own,
    ko: s.ko,
  }
  if (s.b) {
    out.b = wireBody(s.b)
    if (s.hold !== undefined) out.hold = s.hold
    if (s.age !== undefined) out.age = Math.max(0, Math.round(s.age))
  }
  if (s.g) out.g = { n: s.g.n, by: s.g.by, ko: s.g.ko }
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
