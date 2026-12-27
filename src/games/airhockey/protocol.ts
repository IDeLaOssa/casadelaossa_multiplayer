import { RALLY_MAX } from './config'
import type { Body, Side, Vec } from './physics'

/** Parte del st que solo manda el anfitrión: es la autoridad del marcador y del final. */
export type HostPart = {
  /** Distinto en cada arranque del anfitrión: si cambia, el anfitrión ha recargado. */
  epoch: string
  score: Record<Side, number>
  pauseMs: number
  over: Side | null
}

/**
 * Estado de un lado, cada pocos ticks. `hseq` cuenta los traspasos del disco y
 * `own` dice de quién es tras el último: gana el st con mayor `hseq`.
 * `p` (el disco completo) va si quien lo manda es el dueño o repite un traspaso.
 * `g`: gol del anfitrión que ha visto el invitado y aún no está en el marcador.
 */
export type StMsg = {
  t: 'st'
  seq: number
  /** Mazo de quien lo manda. */
  m: Vec
  hseq: number
  own: Side
  p?: Body
  /** Al repetir un traspaso: ms desde que se cedió `p` (para adelantarlo también eso). */
  age?: number
  /** Golpes seguidos sin gol, junto al disco `p`; sin él vale 0. */
  rally?: number
  g?: number
} & Partial<HostPart>

/** Mensajes del air hockey. Las coordenadas son del mundo (las del anfitrión). */
export type AhMsg =
  | StMsg
  /** Latido o saludo, cada 1000 ms en los dos sentidos. `ts`: reloj de quien lo manda. */
  | { t: 'hi'; ts: number }
  /** Respuesta inmediata a un "hi" con su mismo `ts`: mide la ida y vuelta. */
  | { t: 'ho'; ts: number }
  /** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con este marcador. */
  | { t: 'resume'; score: Record<Side, number> }

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const goalsOk = (x: unknown): number | null => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : null)
const sideOk = (x: unknown): x is Side => x === 'host' || x === 'guest'
const EPOCH_MAX = 32
const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

function parseVec(x: unknown): Vec | null {
  return isObj(x) && num(x.x) && num(x.y) ? { x: x.x, y: x.y } : null
}
function parseBody(x: unknown): Body | null {
  return isObj(x) && num(x.x) && num(x.y) && num(x.vx) && num(x.vy) ? { x: x.x, y: x.y, vx: x.vx, vy: x.vy } : null
}
function parseSides<T>(x: unknown, item: (v: unknown) => T | null): Record<Side, T> | null {
  if (!isObj(x)) return null
  const host = item(x.host)
  const guest = item(x.guest)
  return host === null || guest === null ? null : { host, guest }
}

function parseSt(x: Obj): StMsg | null {
  const m = parseVec(x.m)
  if (!m || !seqOk(x.seq) || !seqOk(x.hseq) || !sideOk(x.own)) return null
  const out: StMsg = { t: 'st', seq: x.seq, m, hseq: x.hseq, own: x.own }
  if (x.p !== undefined) {
    const p = parseBody(x.p)
    if (!p) return null
    out.p = p
  }
  if (x.age !== undefined) {
    if (!seqOk(x.age) || !out.p) return null
    out.age = x.age
  }
  if (x.rally !== undefined) {
    if (!Number.isInteger(x.rally) || (x.rally as number) < 0 || !out.p) return null
    // Un contador pasado de vueltas se acota: no merece perder el resto del estado.
    out.rally = Math.min(RALLY_MAX, x.rally as number)
  }
  if (x.g !== undefined) {
    if (!seqOk(x.g)) return null
    out.g = x.g
  }
  if (x.epoch !== undefined) {
    const score = parseSides(x.score, goalsOk)
    const over = x.over === null || sideOk(x.over) ? x.over : undefined
    if (!epochOk(x.epoch) || !score || !num(x.pauseMs) || x.pauseMs < 0 || over === undefined) return null
    Object.assign(out, { epoch: x.epoch, score, pauseMs: x.pauseMs, over })
  }
  return out
}

/** Valida la forma y que todos los números sean finitos. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): AhMsg | null {
  if (!isObj(x)) return null
  switch (x.t) {
    case 'st':
      return parseSt(x)
    case 'hi':
    case 'ho':
      return num(x.ts) ? { t: x.t, ts: x.ts } : null
    case 'resume': {
      const score = parseSides(x.score, goalsOk)
      return score ? { t: 'resume', score } : null
    }
    default:
      return null
  }
}

const r1 = (v: number) => Math.round(v * 10) / 10

/** Forma en la red de un st: coordenadas y velocidades a 1 decimal, sin los campos que no van. */
export function stWire(s: Omit<StMsg, 't'>): Record<string, unknown> {
  const out: Record<string, unknown> = { t: 'st', seq: s.seq, m: { x: r1(s.m.x), y: r1(s.m.y) }, hseq: s.hseq, own: s.own }
  if (s.p) out.p = { x: r1(s.p.x), y: r1(s.p.y), vx: r1(s.p.vx), vy: r1(s.p.vy) }
  if (s.p && s.age !== undefined) out.age = Math.max(0, Math.round(s.age))
  if (s.p && s.rally) out.rally = Math.min(RALLY_MAX, s.rally)
  if (s.g !== undefined) out.g = s.g
  if (s.epoch !== undefined && s.score && s.pauseMs !== undefined && s.over !== undefined) {
    Object.assign(out, { epoch: s.epoch, score: { host: s.score.host, guest: s.score.guest }, pauseMs: Math.round(s.pauseMs), over: s.over })
  }
  return out
}
