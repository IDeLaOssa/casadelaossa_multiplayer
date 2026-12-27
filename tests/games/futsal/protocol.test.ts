import { describe, expect, it } from 'vitest'
import { MATCH_MS } from '../../../src/games/futsal/config'
import { parseMsg, stWire, type StMsg } from '../../../src/games/futsal/protocol'

const pl = { x: 300, y: 700, vx: 10, vy: -20, fx: 0, fy: -1, state: 'free' as const, stateMs: 0, charge: 0, dribbleCd: 0, stealCd: 0 }
const st = (extra: Record<string, unknown> = {}) => ({ t: 'st', seq: 5, pl, kx: 300, hseq: 2, own: 'host', ko: 0, ...extra })
const host = { epoch: 'abc', score: { host: 1, guest: 2 }, clock: 120_000, golden: false, pause: 0, over: null }
const resume = (extra: Record<string, unknown> = {}) => ({ t: 'resume', score: { host: 1, guest: 1 }, clockMs: 60_000, golden: false, ...extra })

describe('parseMsg: ida y vuelta', () => {
  it.each([
    ['st mínimo', st()],
    ['st con balón llevado y edad', st({ b: { x: 1, y: 2, vx: 3, vy: 4 }, hold: true, age: 30 })],
    ['st del anfitrión', st({ b: { x: 1, y: 2, vx: 3, vy: 4 }, ...host })],
    ['st del anfitrión al final', st({ ...host, over: 'guest', golden: true, clock: 0 })],
    ['st del invitado con gol', st({ g: { n: 1_700_000_000_000, by: 'host', ko: 0 } })],
    ['st con descolocado', st({ stun: 1_700_000_000_000 })],
    ['st con saque', st({ hseq: 3, ko: 3 })],
    ['grab', { t: 'grab', hseq: 4 }],
    ['steal', { t: 'steal', n: 99 }],
    ['stun', { t: 'stun', n: 7 }],
    ['hi', { t: 'hi', ts: 12.5 }],
    ['ho', { t: 'ho', ts: 12.5 }],
    ['resume', resume()],
    ['resume en gol de oro', resume({ clockMs: 0, golden: true })],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toEqual(msg)
    expect(parseMsg(JSON.parse(JSON.stringify(msg)))).toEqual(msg)
  })

  it('descarta campos que no son del mensaje', () => {
    expect(parseMsg({ t: 'stun', n: 1, extra: 'x' })).toEqual({ t: 'stun', n: 1 })
  })
})

describe('parseMsg: rechazos', () => {
  it.each([
    ['no es un objeto', null],
    ['tipo desconocido', { t: 'xx' }],
    ['NaN en el jugador', st({ pl: { ...pl, x: NaN } })],
    ['Infinity en kx', st({ kx: Infinity })],
    ['estado desconocido', st({ pl: { ...pl, state: 'flying' } })],
    ['carga fuera de 0..1', st({ pl: { ...pl, charge: 2 } })],
    ['temporizador negativo', st({ pl: { ...pl, stealCd: -1 } })],
    ['own desconocido', st({ own: 'nadie' })],
    ['hseq negativo', st({ hseq: -1 })],
    ['seq negativo', st({ seq: -3 })],
    ['seq no entero', st({ seq: 1.5 })],
    ['ko mayor que hseq', st({ ko: 3 })],
    ['age sin b', st({ age: 10 })],
    ['hold sin b', st({ hold: true })],
    ['balón con NaN', st({ b: { x: 1, y: NaN, vx: 0, vy: 0 } })],
    ['gol con lado desconocido', st({ g: { n: 1, by: 'x', ko: 0 } })],
    ['gol sin ko', st({ g: { n: 1, by: 'host' } })],
    ['stun negativo en st', st({ stun: -1 })],
    ['marcador negativo', st({ ...host, score: { host: -1, guest: 0 } })],
    ['reloj negativo', st({ ...host, clock: -5 })],
    ['golden no booleano', st({ ...host, golden: 1 })],
    ['over desconocido', st({ ...host, over: 'x' })],
    ['grab sin hseq', { t: 'grab' }],
    ['steal con NaN', { t: 'steal', n: NaN }],
    ['stun negativo', { t: 'stun', n: -1 }],
    ['hi sin ts', { t: 'hi' }],
    ['resume con más tiempo que el partido', resume({ clockMs: MATCH_MS + 1 })],
    ['resume con reloj negativo', resume({ clockMs: -1 })],
    ['resume con reloj no entero', resume({ clockMs: 10.5 })],
    ['resume con goles negativos', resume({ score: { host: -1, guest: 0 } })],
    ['resume con más de 99 goles', resume({ score: { host: 100, guest: 0 } })],
    ['resume con gol de oro sin empate', resume({ score: { host: 2, guest: 1 }, clockMs: 0, golden: true })],
    ['resume con gol de oro y tiempo por jugar', resume({ clockMs: 1000, golden: true })],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toBeNull()
  })
})

describe('stWire', () => {
  it('coordenadas y velocidades a 1 decimal; los campos opcionales solo si van', () => {
    const s: Omit<StMsg, 't'> = {
      seq: 1,
      pl: { ...pl, x: 300.123, y: 699.987, vx: 1.26, vy: -3.33, fx: 0.70710678, fy: -0.70710678, state: 'dribble', stateMs: 120.4, charge: 0.33333, dribbleCd: 2400.6, stealCd: 0 },
      kx: 311.17,
      hseq: 0,
      own: 'guest',
      ko: 0,
      b: { x: 1.04, y: 2.06, vx: 3.14159, vy: -2.71828 },
      age: 12.7,
    }
    const w = stWire(s) as Record<string, any>
    expect(w).toEqual({
      t: 'st',
      seq: 1,
      pl: { x: 300.1, y: 700, vx: 1.3, vy: -3.3, fx: 0.707, fy: -0.707, state: 'dribble', stateMs: 120, charge: 0.333, dribbleCd: 2401, stealCd: 0 },
      kx: 311.2,
      hseq: 0,
      own: 'guest',
      ko: 0,
      b: { x: 1, y: 2.1, vx: 3.1, vy: -2.7 },
      age: 13,
    })
    expect(parseMsg(w)).not.toBeNull()
    const bare = stWire({ seq: 2, pl, kx: 300, hseq: 0, own: 'host', ko: 0, age: 5 }) as Record<string, unknown>
    expect('age' in bare).toBe(false)
    expect('b' in bare).toBe(false)
  })

  it('la parte del anfitrión va solo si está completa', () => {
    const w = stWire({ seq: 2, pl, kx: 300, hseq: 0, own: 'host', ko: 0, ...host, clock: 1234.56, pause: 99.6 }) as Record<string, unknown>
    expect(w).toMatchObject({ epoch: 'abc', score: { host: 1, guest: 2 }, clock: 1235, golden: false, pause: 100, over: null })
    expect(parseMsg(w)).not.toBeNull()
  })
})

describe('efecto del balón en el protocolo', () => {
  const b = { x: 1, y: 2, vx: 3, vy: 4 }
  it('es opcional y viaja con el balón', () => {
    expect((parseMsg(st({ b })) as StMsg).b).toEqual(b)
    for (const spin of [-1, -0.5, 0.5, 1]) expect((parseMsg(st({ b: { ...b, spin } })) as StMsg).b).toEqual({ ...b, spin })
  })
  it.each([1.01, -1.5, NaN, Infinity, 'x', null])('rechaza spin %s', (spin) => {
    expect(parseMsg(st({ b: { ...b, spin } }))).toBeNull()
  })
  it('stWire lo redondea y solo lo manda si lo hay', () => {
    const base = { seq: 1, pl, kx: 300, hseq: 0, own: 'host' as const, ko: 0 }
    expect((stWire({ ...base, b: { ...b, spin: 0.123456 } }).b as { spin: number }).spin).toBe(0.123)
    expect(stWire({ ...base, b }).b).toEqual(b)
    expect('spin' in (stWire({ ...base, b }).pl as object)).toBe(false)
  })
})
