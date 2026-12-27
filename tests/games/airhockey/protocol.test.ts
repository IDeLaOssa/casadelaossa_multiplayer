import { describe, expect, it } from 'vitest'
import { parseMsg, stWire } from '../../../src/games/airhockey/protocol'

const guestSt = () => ({ t: 'st', seq: 7, m: { x: 100, y: 200 }, hseq: 3, own: 'guest', p: { x: 250, y: 300, vx: -10.5, vy: 20 } })
const hostSt = () => ({
  t: 'st',
  seq: 9,
  m: { x: 250, y: 765 },
  hseq: 0,
  own: 'host',
  epoch: 'e1',
  score: { host: 2, guest: 1 },
  pauseMs: 0,
  over: null,
})

describe('parseMsg', () => {
  it('acepta st, hi, ho y resume', () => {
    expect(parseMsg(guestSt())).toEqual(guestSt())
    expect(parseMsg(hostSt())).toEqual(hostSt())
    expect(parseMsg({ ...guestSt(), g: 123 })).toMatchObject({ g: 123 })
    expect(parseMsg({ t: 'hi', ts: 12.5 })).toEqual({ t: 'hi', ts: 12.5 })
    expect(parseMsg({ t: 'ho', ts: 0 })).toEqual({ t: 'ho', ts: 0 })
    expect(parseMsg({ t: 'resume', score: { host: 2, guest: 0 } })).toEqual({ t: 'resume', score: { host: 2, guest: 0 } })
  })

  it('el disco p es opcional', () => {
    const { p: _p, ...noP } = guestSt()
    expect(parseMsg(noP)).toEqual(noP)
  })

  it('rechaza st con números no finitos', () => {
    for (const bad of [NaN, Infinity, -Infinity, '3', null]) {
      expect(parseMsg({ ...guestSt(), m: { x: bad, y: 1 } })).toBeNull()
      expect(parseMsg({ ...guestSt(), p: { x: 1, y: 1, vx: bad, vy: 0 } })).toBeNull()
      expect(parseMsg({ ...guestSt(), p: { x: 1, y: bad, vx: 0, vy: 0 } })).toBeNull()
      expect(parseMsg({ ...hostSt(), pauseMs: bad })).toBeNull()
    }
  })

  it('age (edad de un traspaso repetido) es un entero ≥ 0 y solo va con p', () => {
    expect(parseMsg({ ...guestSt(), age: 40 })).toMatchObject({ age: 40 })
    expect(parseMsg({ ...guestSt(), age: -1 })).toBeNull()
    expect(parseMsg({ ...guestSt(), age: 1.5 })).toBeNull()
    expect(parseMsg({ ...guestSt(), age: NaN })).toBeNull()
    const { p: _p, ...noP } = guestSt()
    expect(parseMsg({ ...noP, age: 10 })).toBeNull()
    expect(stWire({ seq: 1, m: { x: 0, y: 0 }, hseq: 1, own: 'guest', p: { x: 1, y: 2, vx: 3, vy: 4 }, age: 33.4 })).toMatchObject({ age: 33 })
  })

  it('rechaza st con own desconocido', () => {
    expect(parseMsg({ ...guestSt(), own: 'nadie' })).toBeNull()
    expect(parseMsg({ ...guestSt(), own: undefined })).toBeNull()
  })

  it('rechaza st con hseq o seq negativos o no enteros', () => {
    expect(parseMsg({ ...guestSt(), hseq: -1 })).toBeNull()
    expect(parseMsg({ ...guestSt(), hseq: 1.5 })).toBeNull()
    expect(parseMsg({ ...guestSt(), hseq: '2' })).toBeNull()
    expect(parseMsg({ ...guestSt(), seq: -1 })).toBeNull()
    expect(parseMsg({ ...guestSt(), seq: undefined })).toBeNull()
    expect(parseMsg({ ...guestSt(), g: -1 })).toBeNull()
    expect(parseMsg({ ...guestSt(), g: 0.5 })).toBeNull()
  })

  it('un st del anfitrión trae epoch, marcador, pausa y final, todos válidos', () => {
    const { score: _s, ...noScore } = hostSt()
    expect(parseMsg(noScore)).toBeNull()
    expect(parseMsg({ ...hostSt(), over: 'nadie' })).toBeNull()
    expect(parseMsg({ ...hostSt(), over: undefined })).toBeNull()
    expect(parseMsg({ ...hostSt(), over: 'guest' })).toMatchObject({ over: 'guest' })
    expect(parseMsg({ ...hostSt(), score: { host: 1.5, guest: 0 } })).toBeNull()
    expect(parseMsg({ ...hostSt(), score: { host: -1, guest: 0 } })).toBeNull()
    expect(parseMsg({ ...hostSt(), pauseMs: -5 })).toBeNull()
    expect(parseMsg({ ...hostSt(), epoch: 7 })).toBeNull()
    expect(parseMsg({ ...hostSt(), epoch: '' })).toBeNull()
    expect(parseMsg({ ...hostSt(), epoch: 'x'.repeat(33) })).toBeNull()
  })

  it('hi y ho necesitan un ts finito', () => {
    expect(parseMsg({ t: 'hi' })).toBeNull()
    expect(parseMsg({ t: 'hi', ts: NaN })).toBeNull()
    expect(parseMsg({ t: 'ho', ts: '1' })).toBeNull()
  })

  it("'resume' lleva un marcador de enteros no negativos", () => {
    expect(parseMsg({ t: 'resume', score: { host: 1.5, guest: 0 } })).toBeNull()
    expect(parseMsg({ t: 'resume', score: { host: -1, guest: 0 } })).toBeNull()
    expect(parseMsg({ t: 'resume', score: { host: 1 } })).toBeNull()
    expect(parseMsg({ t: 'resume' })).toBeNull()
  })

  it('rechaza un t desconocido y cosas que no son mensajes', () => {
    expect(parseMsg({ t: 'snap' })).toBeNull()
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: 1 })).toBeNull()
    expect(parseMsg(null)).toBeNull()
    expect(parseMsg('st')).toBeNull()
    expect(parseMsg(7)).toBeNull()
  })

  it('no copia campos extra', () => {
    expect(parseMsg({ ...guestSt(), extra: 'x', p: { ...guestSt().p, z: 1 } })).toEqual(guestSt())
    expect(parseMsg({ t: 'hi', ts: 1, x: 2 })).toEqual({ t: 'hi', ts: 1 })
  })
})

describe('stWire', () => {
  it('redondea coordenadas y velocidades a 1 decimal y omite lo que no va', () => {
    const w = stWire({ seq: 1, m: { x: 100.123, y: 200.987 }, hseq: 2, own: 'guest', p: { x: 1.04, y: 2.06, vx: 333.333, vy: -77.777 } })
    expect(w).toEqual({ t: 'st', seq: 1, m: { x: 100.1, y: 201 }, hseq: 2, own: 'guest', p: { x: 1, y: 2.1, vx: 333.3, vy: -77.8 } })
    expect(stWire({ seq: 1, m: { x: 0, y: 0 }, hseq: 0, own: 'host' })).toEqual({ t: 'st', seq: 1, m: { x: 0, y: 0 }, hseq: 0, own: 'host' })
    expect(parseMsg(w)).toEqual(w)
  })
})

describe('rally (golpes seguidos sin gol)', () => {
  const p = { x: 1, y: 2, vx: 3, vy: 4 }
  it('es opcional y entero de 0 a 999, y viaja con el disco', () => {
    for (const rally of [0, 1, 999]) expect(parseMsg({ ...guestSt(), p, rally })).toEqual({ ...guestSt(), p, rally })
    expect(parseMsg({ ...guestSt(), p })).toEqual({ ...guestSt(), p })
  })
  it('un entero mayor que 999 se acota: no se pierde el resto del estado', () => {
    for (const rally of [1000, 5000, 1e20]) expect(parseMsg({ ...guestSt(), p, rally })).toEqual({ ...guestSt(), p, rally: 999 })
  })
  it('mal formado o sin disco, se rechaza el mensaje', () => {
    for (const rally of [-1, 1.5, NaN, Infinity, '3', null]) expect(parseMsg({ ...guestSt(), p, rally })).toBeNull()
    const noP: Record<string, unknown> = { ...guestSt() }
    delete noP.p
    expect(parseMsg({ ...noP, rally: 3 })).toBeNull()
  })
  it('stWire lo manda solo con el disco, si no es 0 y acotado a 999', () => {
    const base = { seq: 1, m: { x: 0, y: 0 }, hseq: 0, own: 'host' as const }
    expect(stWire({ ...base, p, rally: 7 }).rally).toBe(7)
    expect(stWire({ ...base, p, rally: 5000 }).rally).toBe(999)
    expect('rally' in stWire({ ...base, p, rally: 0 })).toBe(false)
    expect('rally' in stWire({ ...base, rally: 7 })).toBe(false)
  })
})
