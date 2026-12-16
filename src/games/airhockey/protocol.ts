import type { Body, Side } from './physics'

/** Mensajes del air hockey. Las coordenadas son del mundo (las del anfitrión). */
export type AhMsg =
  /** Objetivo del mazo del invitado. */
  | { t: 'in'; x: number; y: number }
  /** Instantánea del anfitrión. */
  | {
      t: 'snap'
      tick: number
      puck: Body
      mallets: Record<Side, Body>
      score: Record<Side, number>
      pauseMs: number
      over: Side | null
    }
  /** Latido o saludo, cada 1000 ms en los dos sentidos. */
  | { t: 'hi' }

type Obj = Record<string, unknown>

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

function parseBody(x: unknown): Body | null {
  if (!isObj(x) || !num(x.x) || !num(x.y) || !num(x.vx) || !num(x.vy)) return null
  return { x: x.x, y: x.y, vx: x.vx, vy: x.vy }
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
      return num(x.x) && num(x.y) ? { t: 'in', x: x.x, y: x.y } : null
    case 'hi':
      return { t: 'hi' }
    case 'snap': {
      const puck = parseBody(x.puck)
      const mallets = parseSides(x.mallets, parseBody)
      const score = parseSides(x.score, (v) => (num(v) ? v : null))
      const over = x.over === null || x.over === 'host' || x.over === 'guest' ? x.over : undefined
      if (!puck || !mallets || !score || over === undefined || !(Number.isInteger(x.tick) && (x.tick as number) >= 0) || !num(x.pauseMs)) return null
      return { t: 'snap', tick: x.tick as number, puck, mallets, score, pauseMs: x.pauseMs, over }
    }
    default:
      return null
  }
}
