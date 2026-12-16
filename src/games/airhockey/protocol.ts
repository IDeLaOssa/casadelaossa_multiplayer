import type { Body, Side, World } from './physics'

/** Mensajes del air hockey. Las coordenadas son del mundo (las del anfitrión). */
export type AhMsg =
  /** Objetivo del mazo del invitado. `seq` crece con cada envío: el anfitrión descarta los atrasados. */
  | { t: 'in'; x: number; y: number; seq: number }
  /**
   * Instantánea del anfitrión. En la red los cuerpos van sin velocidades y con
   * las coordenadas a 1 decimal (ver `snapWire`); al leerla, vx y vy valen 0.
   */
  | {
      t: 'snap'
      /** Distinto en cada arranque del anfitrión: si cambia, el anfitrión ha recargado. */
      epoch: string
      tick: number
      puck: Body
      mallets: Record<Side, Body>
      score: Record<Side, number>
      pauseMs: number
      over: Side | null
    }
  /** Latido o saludo, cada 1000 ms en los dos sentidos. */
  | { t: 'hi' }
  /** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con este marcador. */
  | { t: 'resume'; score: Record<Side, number> }

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
const goalsOk = (x: unknown): number | null => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : null)
const EPOCH_MAX = 32
const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

/** El invitado solo dibuja posiciones: las velocidades no viajan. */
function parseBody(x: unknown): Body | null {
  if (!isObj(x) || !num(x.x) || !num(x.y)) return null
  return { x: x.x, y: x.y, vx: 0, vy: 0 }
}

const r1 = (v: number) => Math.round(v * 10) / 10
const wireBody = (b: Body) => ({ x: r1(b.x), y: r1(b.y) })

/** Forma en la red de una instantánea del mundo: sin velocidades y con coordenadas a 1 decimal. */
export function snapWire(w: World, epoch: string): Record<string, unknown> {
  return {
    t: 'snap',
    epoch,
    tick: w.tick,
    puck: wireBody(w.puck),
    mallets: { host: wireBody(w.mallets.host), guest: wireBody(w.mallets.guest) },
    score: { host: w.score.host, guest: w.score.guest },
    pauseMs: Math.round(w.pauseMs),
    over: w.over,
  }
}

function parseSides<T>(x: unknown, item: (v: unknown) => T | null): Record<Side, T> | null {
  if (!isObj(x)) return null
  const host = item(x.host)
  const guest = item(x.guest)
  return host === null || guest === null ? null : { host, guest }
}

/** Valida la forma y que todos los números sean finitos. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): AhMsg | null {
  if (!isObj(x)) return null
  switch (x.t) {
    case 'in':
      return num(x.x) && num(x.y) && seqOk(x.seq) ? { t: 'in', x: x.x, y: x.y, seq: x.seq } : null
    case 'hi':
      return { t: 'hi' }
    case 'snap': {
      const puck = parseBody(x.puck)
      const mallets = parseSides(x.mallets, parseBody)
      const score = parseSides(x.score, (v) => (num(v) ? v : null))
      const over = x.over === null || x.over === 'host' || x.over === 'guest' ? x.over : undefined
      if (!puck || !mallets || !score || over === undefined || !(Number.isInteger(x.tick) && (x.tick as number) >= 0) || !num(x.pauseMs)) return null
      if (!epochOk(x.epoch)) return null
      return { t: 'snap', epoch: x.epoch, tick: x.tick as number, puck, mallets, score, pauseMs: x.pauseMs, over }
    }
    case 'resume': {
      const score = parseSides(x.score, goalsOk)
      return score ? { t: 'resume', score } : null
    }
    default:
      return null
  }
}
