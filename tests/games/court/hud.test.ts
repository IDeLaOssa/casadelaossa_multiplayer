import { describe, expect, it } from 'vitest'
import { formatClock, netLevel, netText } from '../../../src/games/court/hud'

describe('formatClock', () => {
  it('m:ss redondeando hacia arriba', () => {
    expect(formatClock(180000)).toBe('3:00')
    expect(formatClock(59001)).toBe('1:00')
    expect(formatClock(-5)).toBe('0:00')
  })
})

describe('netText', () => {
  it('etiqueta según transporte y ruta', () => {
    expect(netText('p2p', 'turn', 40)).toBe('TURN · 40 ms')
    expect(netText('p2p', 'direct', 40)).toBe('Directa · 40 ms')
    expect(netText('p2p', null, 40)).toBe('Directa · 40 ms')
    expect(netText('relay', null, null)).toBe('Relé · —')
    expect(netText('store', null, 300)).toBe('Firestore · 300 ms')
  })
})

describe('netLevel', () => {
  it('ok / warn / bad por umbrales', () => {
    expect(netLevel(null)).toBe('ok')
    expect(netLevel(119)).toBe('ok')
    expect(netLevel(120)).toBe('warn')
    expect(netLevel(249)).toBe('warn')
    expect(netLevel(250)).toBe('bad')
  })
})
