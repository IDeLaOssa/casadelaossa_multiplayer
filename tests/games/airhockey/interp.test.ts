import { describe, expect, it } from 'vitest'
import { initialWorld, type World } from '../../../src/games/airhockey/physics'
import { createSnapBuffer, INTERP_DELAY_MS } from '../../../src/games/airhockey/interp'
import { parseMsg } from '../../../src/games/airhockey/protocol'

function snap(tick: number, x: number): World {
  const w = initialWorld()
  w.tick = tick
  w.puck.x = x
  w.mallets.host.x = x
  w.mallets.guest.x = x
  return w
}

describe('createSnapBuffer', () => {
  it('interpola entre las dos instantáneas que rodean now − INTERP_DELAY_MS', () => {
    expect(INTERP_DELAY_MS).toBe(100)
    const b = createSnapBuffer()
    b.push(snap(1, 0), 0)
    b.push(snap(2, 100), 50)
    const s = b.sample(125)!
    expect(s.puck.x).toBeCloseTo(50)
    expect(s.mallets.host.x).toBeCloseTo(50)
    expect(s.mallets.guest.x).toBeCloseTo(50)
  })

  it('descarta una instantánea con un tick igual o anterior al último', () => {
    const b = createSnapBuffer()
    b.push(snap(5, 10), 0)
    b.push(snap(4, 999), 10)
    b.push(snap(5, 999), 20)
    expect(b.sample(1000)!.puck.x).toBe(10)
    expect(b.sample(1000)!.tick).toBe(5)
  })

  it('una instantánea sola se devuelve tal cual; sin ninguna, null', () => {
    const b = createSnapBuffer()
    expect(b.sample(0)).toBeNull()
    const s = snap(1, 42)
    b.push(s, 0)
    expect(b.sample(0)).toEqual(s)
    expect(b.sample(5000)).toEqual(s)
  })

  it('devuelve la última si no hay una posterior al instante pedido', () => {
    const b = createSnapBuffer()
    b.push(snap(1, 0), 0)
    b.push(snap(2, 100), 50)
    expect(b.sample(400)!.puck.x).toBe(100)
  })

  it('no interpola a través de un gol (el disco se recoloca de golpe)', () => {
    const b = createSnapBuffer()
    const a = snap(1, 0)
    const c = snap(2, 100)
    c.score.host = 1
    b.push(a, 0)
    b.push(c, 50)
    expect(b.sample(125)!.puck.x).toBe(100)
  })
})

describe('parseMsg', () => {
  const okSnap = () => ({ t: 'snap', epoch: 'e1', ...initialWorld() })

  it('acepta los tres tipos de mensaje', () => {
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: 5 })).toEqual({ t: 'in', x: 1, y: 2, seq: 5 })
    expect(parseMsg({ t: 'hi' })).toEqual({ t: 'hi' })
    expect(parseMsg(okSnap())).toEqual(okSnap())
    expect(parseMsg({ ...okSnap(), over: 'guest' })).toMatchObject({ over: 'guest' })
  })

  it('rechaza NaN e infinitos', () => {
    expect(parseMsg({ t: 'in', x: NaN, y: 2 })).toBeNull()
    expect(parseMsg({ t: 'in', x: 1, y: Infinity })).toBeNull()
    const s = okSnap()
    s.puck.x = NaN
    expect(parseMsg(s)).toBeNull()
    expect(parseMsg({ ...okSnap(), tick: NaN })).toBeNull()
  })

  it('exige que tick sea un entero ≥ 0', () => {
    expect(parseMsg({ ...okSnap(), tick: 1.5 })).toBeNull()
    expect(parseMsg({ ...okSnap(), tick: -1 })).toBeNull()
    expect(parseMsg({ ...okSnap(), tick: '3' })).toBeNull()
    expect(parseMsg({ ...okSnap(), tick: 0 })).not.toBeNull()
  })

  it('rechaza un t desconocido y cosas que no son mensajes', () => {
    expect(parseMsg({ t: 'boom', x: 1, y: 2 })).toBeNull()
    expect(parseMsg(null)).toBeNull()
    expect(parseMsg('in')).toBeNull()
    expect(parseMsg(7)).toBeNull()
  })

  it('rechaza la falta de campos', () => {
    expect(parseMsg({ t: 'in', x: 1 })).toBeNull()
    const { score: _s, ...noScore } = okSnap()
    expect(parseMsg(noScore)).toBeNull()
    const s = okSnap() as Record<string, unknown>
    s.mallets = { host: initialWorld().mallets.host }
    expect(parseMsg(s)).toBeNull()
    expect(parseMsg({ ...okSnap(), over: 'nadie' })).toBeNull()
    expect(parseMsg({ ...okSnap(), over: undefined })).toBeNull()
  })

  it('no copia campos extra', () => {
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: 0, extra: 'x' })).toEqual({ t: 'in', x: 1, y: 2, seq: 0 })
  })

  it('acepta una instantánea sin velocidades (como viaja por la red) y las deja a 0', () => {
    const wire = { ...okSnap(), puck: { x: 250.4, y: 450 }, mallets: { host: { x: 1, y: 2 }, guest: { x: 3, y: 4 } } }
    expect(parseMsg(wire)).toMatchObject({ t: 'snap', puck: { x: 250.4, y: 450, vx: 0, vy: 0 }, mallets: { guest: { x: 3, y: 4, vx: 0, vy: 0 } } })
  })

  it("'snap' necesita un epoch de texto corto", () => {
    const { epoch: _e, ...noEpoch } = okSnap()
    expect(parseMsg(noEpoch)).toBeNull()
    expect(parseMsg({ ...okSnap(), epoch: 7 })).toBeNull()
    expect(parseMsg({ ...okSnap(), epoch: '' })).toBeNull()
    expect(parseMsg({ ...okSnap(), epoch: 'x'.repeat(33) })).toBeNull()
    expect(parseMsg(okSnap())).toMatchObject({ epoch: 'e1' })
  })

  it("'resume' lleva un marcador de enteros no negativos", () => {
    expect(parseMsg({ t: 'resume', score: { host: 2, guest: 0 }, x: 1 })).toEqual({ t: 'resume', score: { host: 2, guest: 0 } })
    expect(parseMsg({ t: 'resume', score: { host: 1.5, guest: 0 } })).toBeNull()
    expect(parseMsg({ t: 'resume', score: { host: -1, guest: 0 } })).toBeNull()
    expect(parseMsg({ t: 'resume', score: { host: 1 } })).toBeNull()
    expect(parseMsg({ t: 'resume' })).toBeNull()
  })

  it("'in' necesita un seq entero no negativo", () => {
    expect(parseMsg({ t: 'in', x: 1, y: 2 })).toBeNull()
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: -1 })).toBeNull()
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: 1.5 })).toBeNull()
    expect(parseMsg({ t: 'in', x: 1, y: 2, seq: '3' })).toBeNull()
  })
})
