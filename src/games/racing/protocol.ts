import { BOOST_MAX_S, COUNTDOWN_MS } from './config'
import type { Car } from './car'

/** Jugadores (pensado para N, aunque hoy sean dos). */
export type Side = 'host' | 'guest'
export const PLAYERS: readonly Side[] = ['host', 'guest']

export type Phase = 'waiting' | 'countdown' | 'racing' | 'finished' | 'over'
const PHASES: readonly Phase[] = ['waiting', 'countdown', 'racing', 'finished', 'over']
/** Fases desde las que el invitado pide al anfitrión recargado que siga ('resume'). */
export type ResumePhase = 'countdown' | 'racing' | 'finished'
const RESUME_PHASES: readonly ResumePhase[] = ['countdown', 'racing', 'finished']

/**
 * Lo que viaja de un coche: posición, velocidad, derrape y, si los hay, la carga y el turbo (para
 * dibujarlos). El resto es local de quien lo conduce.
 */
export type WireCar = Omit<Car, 'hb' | 'draft' | 'slip' | 'hit'>

/** Tiempo de carrera por jugador (ms); null = no ha terminado. */
export type Times = Record<Side, number | null>

/** Una carrera no dura más de una hora: tiempos y relojes posibles. */
export const MAX_RACE_MS = 3_600_000
const MAX_LAPS = 99
const MAX_COORD = 1e6
/** Recorrido posible (u): muy por encima de cualquier carrera. */
const MAX_DIST = 1e7
const EPOCH_MAX = 32

/** Parte del st que solo manda el anfitrión. */
export type HostPart = {
  /** Distinto en cada arranque del anfitrión: si cambia, el anfitrión ha recargado. */
  epoch: string
  phase: Phase
  /** Ms que faltan para el «¡Ya!» en el anfitrión al enviar (negativo: ya en carrera). Sin salida fijada, no va. */
  cd?: number
}

/** Estado de un lado ~30/s (p2p) o 15/s (relé). `fin`: mi tiempo, si ya he terminado. */
export type StMsg = { t: 'st'; seq: number; car: WireCar; lap: number; dist: number; fin?: number } & Partial<HostPart>

/** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con esta salida. */
export type ResumeMsg = { t: 'resume'; phase: ResumePhase; goAgoMs: number; finish: Times }

export type OverMsg = { t: 'over'; winner: Side | 'draw'; times: Times }

export type RcMsg =
  | StMsg
  /** El invitado ha terminado con este tiempo; se repite hasta el `fack`. */
  | { t: 'fin'; ms: number }
  /** El anfitrión ha recibido el tiempo `ms` del invitado. */
  | { t: 'fack'; ms: number }
  /** Resultado del anfitrión; se repite. */
  | OverMsg
  | ResumeMsg
  | { t: 'hi'; ts: number }
  | { t: 'ho'; ts: number }

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const coord = (x: unknown): x is number => num(x) && Math.abs(x) <= MAX_COORD
const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const msOk = (x: unknown): x is number => num(x) && x >= 0 && x <= MAX_RACE_MS
const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

function parseCar(x: unknown): WireCar | null {
  if (!isObj(x)) return null
  const { x: cx, y, vx, vy, angle, skid } = x
  if (!coord(cx) || !coord(y) || !coord(vx) || !coord(vy) || !coord(angle) || !num(skid) || skid < 0 || skid > 1) return null
  const out: WireCar = { x: cx, y, vx, vy, angle, skid }
  const { charge, boost } = x
  // La carga y el turbo solo se dibujan: por encima del tope se acotan, sin tirar el estado.
  if (charge !== undefined) {
    if (!num(charge) || charge < 0) return null
    out.charge = Math.min(charge, 1)
  }
  if (boost !== undefined) {
    if (!num(boost) || boost < 0) return null
    out.boost = Math.min(boost, BOOST_MAX_S)
  }
  return out
}

export function parseTimes(x: unknown): Times | null {
  if (!isObj(x)) return null
  const out = {} as Times
  for (const p of PLAYERS) {
    const v = x[p]
    if (v !== null && !msOk(v)) return null
    out[p] = v
  }
  return out
}

function parseSt(x: Obj): StMsg | null {
  const car = parseCar(x.car)
  if (!car || !seqOk(x.seq) || !Number.isInteger(x.lap) || (x.lap as number) < 0 || (x.lap as number) > MAX_LAPS) return null
  if (!num(x.dist) || Math.abs(x.dist) > MAX_DIST) return null
  const out: StMsg = { t: 'st', seq: x.seq, car, lap: x.lap as number, dist: x.dist }
  if (x.fin !== undefined) {
    if (!msOk(x.fin)) return null
    out.fin = x.fin
  }
  if (x.epoch !== undefined || x.phase !== undefined || x.cd !== undefined) {
    if (!epochOk(x.epoch) || !PHASES.includes(x.phase as Phase)) return null
    out.epoch = x.epoch
    out.phase = x.phase as Phase
    if (x.cd !== undefined) {
      if (!num(x.cd) || x.cd > COUNTDOWN_MS || x.cd < -MAX_RACE_MS) return null
      out.cd = x.cd
    }
  }
  return out
}

/** Valida la forma y que todos los números sean finitos y posibles. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): RcMsg | null {
  if (!isObj(x)) return null
  switch (x.t) {
    case 'st':
      return parseSt(x)
    case 'fin':
    case 'fack':
      return msOk(x.ms) ? { t: x.t, ms: x.ms } : null
    case 'over': {
      const times = parseTimes(x.times)
      const w = x.winner
      if (!times || (w !== 'draw' && !PLAYERS.includes(w as Side))) return null
      // Gana quien ha terminado.
      if (w !== 'draw' && times[w as Side] === null) return null
      return { t: 'over', winner: w as Side | 'draw', times }
    }
    case 'resume': {
      const finish = parseTimes(x.finish)
      if (!finish || !RESUME_PHASES.includes(x.phase as ResumePhase)) return null
      if (!num(x.goAgoMs) || x.goAgoMs < -COUNTDOWN_MS || x.goAgoMs > MAX_RACE_MS) return null
      return { t: 'resume', phase: x.phase as ResumePhase, goAgoMs: x.goAgoMs, finish }
    }
    case 'hi':
    case 'ho':
      return num(x.ts) ? { t: x.t, ts: x.ts } : null
    default:
      return null
  }
}

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10_000) / 10_000
/** Ángulo en (−π, π]. */
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/** Forma en la red de un st: coordenadas a 1 decimal, ángulo a 4, tiempos en ms enteros, sin `hb`. */
export function stWire(s: Omit<StMsg, 't' | 'car'> & { car: Car }): Record<string, unknown> {
  const c = s.car
  const out: Record<string, unknown> = {
    t: 'st',
    seq: s.seq,
    car: { x: r1(c.x), y: r1(c.y), vx: r1(c.vx), vy: r1(c.vy), angle: r4(wrap(c.angle)), skid: r2(Math.min(1, Math.max(0, c.skid))) },
    lap: s.lap,
    dist: r1(s.dist),
  }
  const wire = out.car as Record<string, number>
  const charge = r2(Math.min(1, Math.max(0, c.charge ?? 0)))
  if (charge > 0) wire.charge = charge
  const boost = r2(Math.min(BOOST_MAX_S, Math.max(0, c.boost ?? 0)))
  if (boost > 0) wire.boost = boost
  if (s.fin !== undefined) out.fin = Math.round(s.fin)
  if (s.epoch !== undefined && s.phase !== undefined) {
    out.epoch = s.epoch
    out.phase = s.phase
    if (s.cd !== undefined) out.cd = Math.round(s.cd)
  }
  return out
}
