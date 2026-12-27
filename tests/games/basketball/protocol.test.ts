import { describe, expect, it } from 'vitest'
import { MATCH_MS, RIM } from '../../../src/games/basketball/config'
import { initialWorld, type ShotInFlight } from '../../../src/games/basketball/physics'
import { parseMsg, stWire, type StMsg } from '../../../src/games/basketball/protocol'
import { driveKind, releaseDrive, releaseShot } from '../../../src/games/basketball/shot'

const pl = { x: 300, y: 350, vx: 10, vy: -20, fx: 1, fy: 0, state: 'free' as const, stateMs: 0, meterMs: 0, dribbleCd: 0, stealCd: 0 }
const st = (extra: Record<string, unknown> = {}) => ({ t: 'st', seq: 5, pl, hseq: 2, own: 'host', ko: 0, ...extra })
const ball = { x: 1, y: 2, z: 3, vx: 4, vy: 5, vz: 6 }
const shot = { n: 1_700_000_000_001, by: 'host', points: 3, make: true, from: { x: 420, y: 350 }, t: 120, T: 980, seed: 123456789 }
const host = { epoch: 'abc', score: { host: 19, guest: 2 }, clock: 120_000, golden: false, pause: 0, over: null }
const resume = (extra: Record<string, unknown> = {}) => ({ t: 'resume', score: { host: 1, guest: 1 }, clockMs: 60_000, golden: false, ...extra })

describe('parseMsg: ida y vuelta', () => {
  it.each([
    ['st mínimo', st()],
    ['st cargando el tiro', st({ pl: { ...pl, state: 'shooting', meterMs: 480 } })],
    ['st con balón llevado, edad y regla de sacar', st({ b: ball, hold: true, age: 30, lt: 'host', mc: 'host' })],
    ['st con balón suelto sin último toque', st({ b: ball, hold: false, lt: null, mc: null })],
    ['st con tiro en el aire', st({ b: ball, hold: true, lt: 'host', mc: null, shot })],
    ['st con finta', st({ pl: { ...pl, state: 'fake', stateMs: 200 } })],
    ['tiro con kind, timing y contest', st({ b: ball, hold: true, shot: { ...shot, kind: 'jump', timing: 'green', contest: 0.5 } })],
    ['bandeja', st({ b: ball, hold: true, shot: { ...shot, from: { x: 780, y: 350 }, points: 2, T: 380, kind: 'layup' } })],
    ['mate', st({ b: ball, hold: true, shot: { ...shot, from: { x: 830, y: 350 }, points: 2, T: 300, kind: 'dunk', contest: 0 } })],
    ['tiro muy tarde', st({ b: ball, hold: true, shot: { ...shot, timing: 'veryLate', contest: 1 } })],
    ['st con tiro de 2 que falla', st({ b: ball, hold: true, shot: { ...shot, points: 2, make: false, T: 300 } })],
    ['st del anfitrión', st({ b: ball, ...host })],
    ['st del anfitrión al final', st({ ...host, over: 'guest', golden: true, clock: 0 })],
    ['st del invitado con canasta', st({ g: { n: 1_700_000_000_000, by: 'guest', points: 3, poss: 2 } })],
    ['st con descolocado', st({ stun: 1_700_000_000_000 })],
    ['st con saque', st({ hseq: 3, ko: 3 })],
    ['block a un tiro', { t: 'block', n: 1_700_000_000_001, hseq: 4 }],
    ['block a una carga', { t: 'block', n: -1, hseq: 4 }],
    ['grab', { t: 'grab', hseq: 4 }],
    ['steal', { t: 'steal', n: 99 }],
    ['stun', { t: 'stun', n: 7 }],
    ['hi', { t: 'hi', ts: 12.5 }],
    ['ho', { t: 'ho', ts: 12.5 }],
    ['resume', resume()],
    ['resume en canasta de oro', resume({ clockMs: 0, golden: true })],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toEqual(msg)
    expect(parseMsg(JSON.parse(JSON.stringify(msg)))).toEqual(msg)
  })

  it('descarta campos que no son del mensaje', () => {
    expect(parseMsg({ t: 'block', n: 1, hseq: 0, extra: 'x' })).toEqual({ t: 'block', n: 1, hseq: 0 })
  })
})

describe('parseMsg: rechazos', () => {
  it.each([
    ['no es un objeto', null],
    ['tipo desconocido', { t: 'xx' }],
    ['NaN en el jugador', st({ pl: { ...pl, x: NaN } })],
    ['estado desconocido', st({ pl: { ...pl, state: 'flying' } })],
    ['medidor negativo', st({ pl: { ...pl, meterMs: -1 } })],
    ['medidor infinito', st({ pl: { ...pl, meterMs: Infinity } })],
    ['mate lejos del aro', st({ b: ball, shot: { ...shot, points: 2, T: 300, kind: 'dunk' } })],
    ['bandeja lejos del aro', st({ b: ball, shot: { ...shot, points: 2, T: 380, kind: 'layup' } })],
    ['tiro desde fuera de la pista', st({ b: ball, shot: { ...shot, from: { x: -500, y: 350 } } })],
    ['tiro desde muy por debajo de la pista', st({ b: ball, shot: { ...shot, from: { x: 500, y: 5000 } } })],
    ['tiro más allá de su vuelo', st({ b: ball, shot: { ...shot, t: 981 } })],
    ['kind desconocido', st({ b: ball, shot: { ...shot, kind: 'hook' } })],
    ['timing desconocido', st({ b: ball, shot: { ...shot, timing: 'perfect' } })],
    ['contest negativo', st({ b: ball, shot: { ...shot, contest: -0.1 } })],
    ['contest mayor que 1', st({ b: ball, shot: { ...shot, contest: 1.1 } })],
    ['contest NaN', st({ b: ball, shot: { ...shot, contest: NaN } })],
    ['temporizador negativo', st({ pl: { ...pl, stealCd: -1 } })],
    ['own desconocido', st({ own: 'nadie' })],
    ['hseq negativo', st({ hseq: -1 })],
    ['seq no entero', st({ seq: 1.5 })],
    ['ko mayor que hseq', st({ ko: 3 })],
    ['age sin b', st({ age: 10 })],
    ['hold sin b', st({ hold: true })],
    ['balón con NaN', st({ b: { ...ball, z: NaN } })],
    ['balón sin z', st({ b: { x: 1, y: 2, vx: 0, vy: 0 } })],
    ['último toque desconocido', st({ b: ball, lt: 'x' })],
    ['regla de sacar desconocida', st({ b: ball, mc: 'x' })],
    ['tiro sin balón', st({ shot })],
    ['tiro de 1 punto', st({ b: ball, shot: { ...shot, points: 1 } })],
    ['tiro de 4 puntos', st({ b: ball, shot: { ...shot, points: 4 } })],
    ['vuelo demasiado corto', st({ b: ball, shot: { ...shot, T: 299 } })],
    ['vuelo demasiado largo', st({ b: ball, shot: { ...shot, T: 2001 } })],
    ['tiro con NaN', st({ b: ball, shot: { ...shot, t: NaN } })],
    ['tiro con origen NaN', st({ b: ball, shot: { ...shot, from: { x: NaN, y: 1 } } })],
    ['tiro con tiempo negativo', st({ b: ball, shot: { ...shot, t: -1 } })],
    ['tiro con tirador desconocido', st({ b: ball, shot: { ...shot, by: 'x' } })],
    ['tiro con make no booleano', st({ b: ball, shot: { ...shot, make: 1 } })],
    ['semilla negativa', st({ b: ball, shot: { ...shot, seed: -1 } })],
    ['semilla de más de 32 bits', st({ b: ball, shot: { ...shot, seed: 2 ** 32 } })],
    ['canasta de 1 punto', st({ g: { n: 1, by: 'guest', points: 1, poss: 1 } })],
    ['canasta sin posesión', st({ g: { n: 1, by: 'guest', points: 2 } })],
    ['canasta con lado desconocido', st({ g: { n: 1, by: 'x', points: 2, poss: 1 } })],
    ['marcador negativo', st({ ...host, score: { host: -1, guest: 0 } })],
    ['reloj negativo', st({ ...host, clock: -5 })],
    ['over desconocido', st({ ...host, over: 'x' })],
    ['block sin hseq', { t: 'block', n: 1 }],
    ['block con n NaN', { t: 'block', n: NaN, hseq: 0 }],
    ['block con n negativo distinto de -1', { t: 'block', n: -2, hseq: 0 }],
    ['grab sin hseq', { t: 'grab' }],
    ['steal con NaN', { t: 'steal', n: NaN }],
    ['hi sin ts', { t: 'hi' }],
    ['resume con más tiempo que el partido', resume({ clockMs: MATCH_MS + 1 })],
    ['resume con canasta de oro sin empate', resume({ score: { host: 2, guest: 1 }, clockMs: 0, golden: true })],
  ])('%s', (_name, msg) => {
    expect(parseMsg(msg)).toBeNull()
  })
})

describe('stWire', () => {
  it('redondea, acota el medidor y los opcionales solo si van', () => {
    const s: Omit<StMsg, 't'> = {
      seq: 1,
      pl: { ...pl, x: 300.123, y: 349.987, state: 'shooting', meterMs: 480.4 },
      hseq: 0,
      own: 'host',
      ko: 0,
      b: { x: 1.04, y: 2.06, z: 3.33, vx: 3.14159, vy: -2.71828, vz: 0.04 },
      hold: true,
      lt: 'host',
      mc: null,
      shot: { n: 7, by: 'host', points: 3, make: true, from: { x: 420.04, y: 350.06 }, t: 12.34, T: 978.66, seed: 99 },
    }
    const w = stWire(s) as Record<string, any>
    expect(w.pl).toMatchObject({ x: 300.1, y: 350, state: 'shooting', meterMs: 480 })
    expect(w.b).toEqual({ x: 1, y: 2.1, z: 3.3, vx: 3.1, vy: -2.7, vz: 0 })
    expect(w.shot).toEqual({ n: 7, by: 'host', points: 3, make: true, from: { x: 420, y: 350.1 }, t: 12.3, T: 978.7, seed: 99 })
    expect(w).toMatchObject({ hold: true, lt: 'host', mc: null })
    expect(parseMsg(w)).not.toBeNull()
    const bare = stWire({ seq: 2, pl, hseq: 0, own: 'host', ko: 0, age: 5, shot: s.shot }) as Record<string, unknown>
    expect('age' in bare).toBe(false)
    expect('b' in bare).toBe(false)
    expect('shot' in bare).toBe(false)
  })

  it('manda kind, timing y contest del tiro; el medidor no pasa de 950', () => {
    const w = stWire({
      seq: 1, pl: { ...pl, state: 'shooting', meterMs: 966 }, hseq: 0, own: 'host', ko: 0, b: ball,
      shot: { n: 7, by: 'host', points: 3, make: true, from: { x: 420, y: 350 }, t: 0, T: 980, seed: 9, kind: 'jump', timing: 'early', contest: 0.12345 },
    }) as Record<string, any>
    expect(w.pl.meterMs).toBe(950)
    expect(w.shot).toMatchObject({ kind: 'jump', timing: 'early', contest: 0.123 })
    expect(parseMsg(w)).not.toBeNull()
  })

  it('la parte del anfitrión va solo si está completa', () => {
    const w = stWire({ seq: 2, pl, hseq: 0, own: 'host', ko: 0, ...host, clock: 1234.56, pause: 99.6 }) as Record<string, unknown>
    expect(w).toMatchObject({ epoch: 'abc', score: { host: 19, guest: 2 }, clock: 1235, golden: false, pause: 100, over: null })
    expect(parseMsg(w)).not.toBeNull()
  })
})

describe('versión antigua y tiros legítimos', () => {
  it.each([951, 1199, 1e9])('un medidor de %d ms se acota a 950 en vez de tirar el estado', (meterMs) => {
    const msg = parseMsg(st({ pl: { ...pl, state: 'shooting', meterMs } }))
    expect(msg).toMatchObject({ pl: { meterMs: 950 } })
  })

  it('ningún tiro de la simulación se rechaza en todo su vuelo, con o sin kind', () => {
    let n = 0
    let drives = 0
    for (let x = 22; x <= 978; x += 41) {
      for (let y = 22; y <= 678; y += 41) {
        const w = initialWorld()
        const d = Math.hypot(RIM.x - x, RIM.y - y) || 1
        Object.assign(w.players.host, { x, y, vx: ((RIM.x - x) / d) * 240, vy: ((RIM.y - y) / d) * 240 })
        const drive = driveKind(w, 'host')
        const shots = [releaseShot(w, 'host', 620, 1, 7).shot!]
        if (drive) {
          drives++
          shots.push(releaseDrive(w, 'host', drive, 2, 7).shot!)
        }
        for (const s of shots) {
          const old: ShotInFlight = { ...s }
          delete old.kind
          for (const sh of [s, old]) {
            for (const t of [0, sh.T / 2, sh.T - 0.01]) {
              const wire = stWire({ seq: 1, pl, hseq: 0, own: 'host', ko: 0, b: ball, shot: { ...sh, t } })
              expect(parseMsg(wire), `${x},${y} ${sh.kind}`).not.toBeNull()
              n++
            }
          }
        }
      }
    }
    expect(n).toBeGreaterThan(2000)
    expect(drives).toBeGreaterThan(10)
  })
})
