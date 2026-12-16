import { describe, expect, it } from 'vitest'
import { createTrack, RIVAL_DELAY_MS } from '../../../src/games/airhockey/interp'

describe('RIVAL_DELAY_MS', () => {
  it('50 ms en p2p y 100 ms en el relé', () => {
    expect(RIVAL_DELAY_MS).toEqual({ p2p: 50, relay: 100, store: 100 })
  })
})

describe('createTrack', () => {
  it('interpola entre las dos posiciones que rodean now − delay', () => {
    const t = createTrack()
    t.push({ x: 0, y: 0 }, 0)
    t.push({ x: 100, y: 200 }, 50)
    expect(t.sample(75, 50)).toEqual({ x: 50, y: 100 })
    expect(t.sample(125, 100)).toEqual({ x: 50, y: 100 })
  })

  it('una posición sola se devuelve tal cual; sin ninguna, null', () => {
    const t = createTrack()
    expect(t.sample(0, 50)).toBeNull()
    t.push({ x: 42, y: 1 }, 0)
    expect(t.sample(0, 50)).toEqual({ x: 42, y: 1 })
    expect(t.sample(5000, 50)).toEqual({ x: 42, y: 1 })
  })

  it('sin posterior al instante pedido, la última; antes de todas, la primera', () => {
    const t = createTrack()
    t.push({ x: 0, y: 0 }, 100)
    t.push({ x: 100, y: 0 }, 150)
    expect(t.sample(400, 50)!.x).toBe(100)
    expect(t.sample(100, 50)!.x).toBe(0)
  })

  it('el retraso puede cambiar de una muestra a otra', () => {
    const t = createTrack()
    t.push({ x: 0, y: 0 }, 0)
    t.push({ x: 100, y: 0 }, 100)
    expect(t.sample(100, 50)!.x).toBeCloseTo(50)
    expect(t.sample(100, 100)!.x).toBeCloseTo(0)
  })

  it('una posición con el mismo instante que la anterior la sustituye', () => {
    const t = createTrack()
    t.push({ x: 0, y: 0 }, 0)
    t.push({ x: 10, y: 0 }, 0)
    expect(t.sample(100, 50)).toEqual({ x: 10, y: 0 })
  })
})
