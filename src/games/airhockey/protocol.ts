import { epochOk, seqOk } from '../realtime/host-guest'
import { winGoals } from './config'
import type { Body, Side, Vec, World } from './physics'

/** Mensajes del air hockey. Las coordenadas son del mundo (las del anfitrión). */
export type AhMsg =
  /** Objetivo del mazo del invitado. `seq` crece con cada envío: el anfitrión descarta los atrasados. */
  | { t: 'in'; x: number; y: number; seq: number }
  /**
   * Instantánea del anfitrión. En la red los cuerpos van sin velocidades y con
   * las coordenadas a 1 decimal (ver `snapWire`); al leerla, vx y vy valen 0.
   */
  | ({
      t: 'snap'
      /** Distinto en cada arranque del anfitrión: si cambia, el anfitrión ha recargado. */
      epoch: string
    } & World)
  /** Latido o saludo, cada 1000 ms en los dos sentidos. */
  | { t: 'hi' }
  /** El invitado ha visto un epoch nuevo: pide al anfitrión recargado que siga con este marcador. */
  | { t: 'resume'; score: Record<Side, number> }

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const goalsOk = (x: unknown): number | null => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : null)

/** El invitado solo dibuja posiciones: las velocidades no viajan. */
function parseBody(x: unknown): Body | null {
  if (!isObj(x) || !num(x.x) || !num(x.y)) return null
  return { x: x.x, y: x.y, vx: 0, vy: 0 }
}

const r1 = (v: number) => Math.round(v * 10) / 10
const wireBody = (b: Body) => ({ x: r1(b.x), y: r1(b.y) })

function parseSides<T>(x: unknown, item: (v: unknown) => T | null): Record<Side, T> | null {
  if (!isObj(x)) return null
  const host = item(x.host)
  const guest = item(x.guest)
  return host === null || guest === null ? null : { host, guest }
}

/** Objetivo del invitado en la red (sin `t` ni `seq`). */
export const inputWire = (v: Vec): Obj => ({ x: v.x, y: v.y })

export const parseInput = (x: Obj): Vec | null => (num(x.x) && num(x.y) ? { x: x.x, y: x.y } : null)

/** Forma en la red de una instantánea del mundo (sin `t` ni `epoch`): sin velocidades y con coordenadas a 1 decimal. */
export function snapWire(w: World): Obj {
  return {
    tick: w.tick,
    puck: wireBody(w.puck),
    mallets: { host: wireBody(w.mallets.host), guest: wireBody(w.mallets.guest) },
    score: { host: w.score.host, guest: w.score.guest },
    pauseMs: Math.round(w.pauseMs),
    over: w.over,
  }
}

/** Mundo de una instantánea (sin `t` ni `epoch`); null si falta algo o hay números no finitos. */
export function parseSnap(x: Obj): World | null {
  const puck = parseBody(x.puck)
  const mallets = parseSides(x.mallets, parseBody)
  const score = parseSides(x.score, (v) => (num(v) ? v : null))
  const over = x.over === null || x.over === 'host' || x.over === 'guest' ? x.over : undefined
  if (!puck || !mallets || !score || over === undefined || !(Number.isInteger(x.tick) && (x.tick as number) >= 0) || !num(x.pauseMs)) return null
  return { tick: x.tick as number, puck, mallets, score, pauseMs: x.pauseMs, over }
}

/** Marcador de un 'resume' o de sessionStorage: enteros en [0, winGoals() − 1]. */
export function parseScore(x: unknown): Record<Side, number> | null {
  const max = winGoals() - 1
  return parseSides(x, (v) => {
    const n = goalsOk(v)
    return n !== null && n <= max ? n : null
  })
}

/** Valida la forma y que todos los números sean finitos. Devuelve una copia limpia o null. */
export function parseMsg(x: unknown): AhMsg | null {
  if (!isObj(x)) return null
  switch (x.t) {
    case 'in': {
      const v = parseInput(x)
      return v && seqOk(x.seq) ? { t: 'in', ...v, seq: x.seq } : null
    }
    case 'hi':
      return { t: 'hi' }
    case 'snap': {
      const w = parseSnap(x)
      return w && epochOk(x.epoch) ? { t: 'snap', epoch: x.epoch, ...w } : null
    }
    case 'resume': {
      const score = parseSides(x.score, goalsOk)
      return score ? { t: 'resume', score } : null
    }
    default:
      return null
  }
}
