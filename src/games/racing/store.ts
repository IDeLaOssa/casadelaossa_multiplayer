import type { Car } from './car'
import { MAX_RACE_MS, PLAYERS, parseTimes, type Side, type Times } from './protocol'
import type { Progress } from './race'

// sessionStorage puede no existir o fallar (modo privado): entonces se sigue sin él.
export function storageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k)
  } catch {
    return null
  }
}
export function storageSet(k: string, v: string): void {
  try {
    sessionStorage.setItem(k, v)
  } catch {
    /* sin almacenamiento */
  }
}
export function storageRemove(k: string): void {
  try {
    sessionStorage.removeItem(k)
  } catch {
    /* sin almacenamiento */
  }
}

function readJson(k: string): unknown {
  try {
    return JSON.parse(storageGet(k) ?? 'null') as unknown
  } catch {
    return null
  }
}

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const msOk = (x: unknown): x is number => num(x) && x >= 0 && x <= MAX_RACE_MS

/** Mi coche y mi progreso: lo que sobrevive a mi recarga (`rc-me:{matchId}`). */
export type MyState = { car: Car; progress: Progress }

export function loadMe(k: string): MyState | null {
  const v = readJson(k)
  if (!isObj(v) || !isObj(v.car) || !isObj(v.progress)) return null
  const c = v.car
  const p = v.progress
  if (![c.x, c.y, c.vx, c.vy, c.angle, c.skid].every(num) || (c.hb !== undefined && !num(c.hb))) return null
  if (!Number.isInteger(p.lap) || (p.lap as number) < 0 || !num(p.s) || !Number.isInteger(p.i) || (p.i as number) < 0 || !num(p.dist)) return null
  if (p.finishMs !== null && !msOk(p.finishMs)) return null
  if (!Array.isArray(p.trace) || !p.trace.every(num)) return null
  const car: Car = { x: c.x as number, y: c.y as number, vx: c.vx as number, vy: c.vy as number, angle: c.angle as number, skid: c.skid as number }
  if (c.hb !== undefined) car.hb = c.hb as number
  return {
    car,
    progress: { lap: p.lap as number, s: p.s as number, i: p.i as number, dist: p.dist as number, finishMs: p.finishMs as number | null, trace: (p.trace as number[]).slice() },
  }
}

/** Mi tiempo de llegada aún sin acuse del anfitrión (`rc-fin:{matchId}`, solo el invitado). */
export function loadFin(k: string): number | null {
  const v = readJson(k)
  return msOk(v) ? v : null
}

/** Resultado que ya decidió el anfitrión (`rc-over:{matchId}`): tras recargar, se repite igual. */
export type Result = { winner: Side | 'draw'; times: Times }

export function loadResult(k: string): Result | null {
  const v = readJson(k)
  if (!isObj(v)) return null
  const times = parseTimes(v.times)
  const w = v.winner
  if (!times || (w !== 'draw' && !PLAYERS.includes(w as Side))) return null
  return { winner: w as Side | 'draw', times }
}
