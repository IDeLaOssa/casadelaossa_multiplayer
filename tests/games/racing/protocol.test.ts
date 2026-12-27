import { describe, expect, it } from 'vitest'
import { MAX_RACE_MS, parseMsg, stWire } from '../../../src/games/racing/protocol'

const car = { x: 120.5, y: -300.2, vx: 410.3, vy: -12.1, angle: -1.571, skid: 0.25 }
const st = (extra: Record<string, unknown> = {}) => ({ t: 'st', seq: 1_700_000_000_005, car, lap: 1, dist: 7012.4, ...extra })
const host = { epoch: 'abc123', phase: 'racing' }
const times = { host: 83_456, guest: null }
const resume = (extra: Record<string, unknown> = {}) => ({ t: 'resume', phase: 'racing', goAgoMs: 41_000, finish: { host: null, guest: null }, ...extra })

describe('parseMsg: ida y vuelta', () => {
  it.each([
    ['st mínimo', st()],
    ['st en parrilla (dist negativo)', st({ lap: 0, dist: -35.5 })],
    ['st de quien ya ha terminado', st({ lap: 3, fin: 83_456 })],
    ['st del anfitrión en cuenta atrás', st({ epoch: 'abc123', phase: 'countdown', cd: 2_400 })],
    ['st del anfitrión en carrera (cd negativo)', st({ ...host, cd: -41_000 })],
    ['st del anfitrión esperando', st({ epoch: 'abc123', phase: 'waiting' })],
    ['fin', { t: 'fin', ms: 83_456 }],
    ['fack', { t: 'fack', ms: 83_456 }],
    ['over con ganador', { t: 'over', winner: 'host', times }],
    ['over con empate', { t: 'over', winner: 'draw', times: { host: 90_000, guest: 90_000 } }],
    ['resume', resume()],
    ['resume en cuenta atrás', resume({ phase: 'countdown', goAgoMs: -1200 })],
    ['resume de quien ya terminó', resume({ phase: 'finished', finish: { host: null, guest: 83_000 } })],
    ['hi', { t: 'hi', ts: 12.5 }],
    ['ho', { t: 'ho', ts: 12.5 }],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toEqual(msg)
    expect(parseMsg(JSON.parse(JSON.stringify(msg)))).toEqual(msg)
  })

  it('descarta campos que no son del mensaje (y el freno de mano local del coche)', () => {
    expect(parseMsg({ t: 'fin', ms: 1, extra: 'x' })).toEqual({ t: 'fin', ms: 1 })
    expect(parseMsg(st({ car: { ...car, hb: 1 } }))).toEqual(st())
  })
})

describe('parseMsg: rechazos', () => {
  it.each([
    ['no es un objeto', null],
    ['tipo desconocido', { t: 'xx' }],
    ['NaN en el coche', st({ car: { ...car, x: NaN } })],
    ['Infinity en el coche', st({ car: { ...car, vy: Infinity } })],
    ['coche sin ángulo', st({ car: { x: 1, y: 2, vx: 0, vy: 0, skid: 0 } })],
    ['derrape fuera de 0..1', st({ car: { ...car, skid: 2 } })],
    ['lap negativo', st({ lap: -1 })],
    ['lap no entero', st({ lap: 1.5 })],
    ['dist NaN', st({ dist: NaN })],
    ['seq negativo', st({ seq: -1 })],
    ['fin negativo en el st', st({ fin: -1 })],
    ['fin del st por encima de una hora', st({ fin: MAX_RACE_MS + 1 })],
    ['epoch sin fase', st({ epoch: 'abc' })],
    ['fase desconocida', st({ epoch: 'abc', phase: 'paused' })],
    ['fase sin epoch', st({ phase: 'racing' })],
    ['cd NaN', st({ ...host, cd: NaN })],
    ['cd mayor que la cuenta atrás', st({ ...host, cd: 60_000 })],
    ['fin negativo', { t: 'fin', ms: -1 }],
    ['fin por encima de una hora', { t: 'fin', ms: MAX_RACE_MS + 1 }],
    ['fin NaN', { t: 'fin', ms: NaN }],
    ['fack sin ms', { t: 'fack' }],
    ['over con ganador desconocido', { t: 'over', winner: 'nadie', times }],
    ['over con un tiempo fuera de rango', { t: 'over', winner: 'host', times: { host: -5, guest: null } }],
    ['over sin un jugador en los tiempos', { t: 'over', winner: 'host', times: { host: 1 } }],
    ['over: el ganador no ha terminado', { t: 'over', winner: 'guest', times }],
    ['resume con fase desconocida', resume({ phase: 'paused' })],
    ['resume en espera', resume({ phase: 'waiting' })],
    ['resume con goAgoMs NaN', resume({ goAgoMs: NaN })],
    ['resume con goAgoMs por encima de una hora', resume({ goAgoMs: MAX_RACE_MS + 1 })],
    ['resume con un tiempo NaN', resume({ finish: { host: NaN, guest: null } })],
    ['hi sin ts', { t: 'hi' }],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toBeNull()
  })
})

describe('stWire', () => {
  it('redondea, quita `hb` y vuelve a pasar por parseMsg', () => {
    const w = stWire({
      seq: 9,
      car: { x: 1.234, y: 2.345, vx: 3.456, vy: 4.567, angle: 0.123456, skid: 0.33333, hb: 1 },
      lap: 2,
      dist: 1234.5678,
      fin: 83_456.4,
      epoch: 'e1',
      phase: 'finished',
      cd: -83_000.6,
    })
    expect(w).toEqual({
      t: 'st',
      seq: 9,
      car: { x: 1.2, y: 2.3, vx: 3.5, vy: 4.6, angle: 0.1235, skid: 0.33 },
      lap: 2,
      dist: 1234.6,
      fin: 83_456,
      epoch: 'e1',
      phase: 'finished',
      cd: -83_001,
    })
    expect(parseMsg(w)).toEqual(w)
  })
})

describe('turbo y rebufo por la red', () => {
  it('charge y boost son opcionales: con ellos o sin ellos, ida y vuelta', () => {
    expect(parseMsg(st())).toEqual(st())
    const extra = st({ car: { ...car, charge: 0.6, boost: 0.9 } })
    expect(parseMsg(JSON.parse(JSON.stringify(extra)))).toEqual(extra)
  })

  it.each([
    ['charge infinita', { charge: Infinity }],
    ['charge negativo', { charge: -0.1 }],
    ['charge NaN', { charge: NaN }],
    ['charge texto', { charge: '1' }],
    ['boost negativo', { boost: -1 }],
    ['boost infinito', { boost: Infinity }],
    ['boost null', { boost: null }],
  ])('%s: se rechaza el mensaje', (_n, extra) => {
    expect(parseMsg(st({ car: { ...car, ...extra } }))).toBeNull()
  })

  it('una carga o un turbo por encima del tope se acotan, sin tirar el estado', () => {
    expect(parseMsg(st({ car: { ...car, charge: 1.1, boost: 2 } }))).toMatchObject({ car: { charge: 1, boost: 1.1 } })
  })

  it('stWire solo los manda cuando hay algo, sin el estado local del rebufo', () => {
    const base = { seq: 1, lap: 0, dist: 0 }
    const off = stWire({ ...base, car: { ...car, charge: 0, boost: 0, draft: 0, slip: 0 } })
    expect(Object.keys(off.car as object).sort()).toEqual(['angle', 'skid', 'vx', 'vy', 'x', 'y'])
    const on = stWire({ ...base, car: { ...car, charge: 0.456, boost: 0.789, draft: 1, slip: 1, hit: 100 } })
    expect(on.car).toMatchObject({ charge: 0.46, boost: 0.79 })
    expect(Object.keys(on.car as object)).toHaveLength(8)
  })

  it('un coche con turbo y rebufo (731 u/s) no se rechaza', () => {
    expect(parseMsg(st({ car: { ...car, vx: 731, boost: 1.1 } }))).not.toBeNull()
  })
})
