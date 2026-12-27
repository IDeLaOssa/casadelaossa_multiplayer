import { Chess, type Square } from 'chess.js'
import { describe, expect, it } from 'vitest'
import {
  dragPremove, dropPremove, NO_PREMOVE, premoveTargets, resolvePremove, tapPremove, type PremoveState,
} from '../../../src/games/chess/premove'

const start = () => new Chess()
/** Toca las casillas en orden, preparando para `color`. */
const taps = (chess: Chess, color: 'w' | 'b', ...sqs: Square[]): PremoveState =>
  sqs.reduce((s, sq) => tapPremove(s, sq, chess, color), NO_PREMOVE)
const targets = (chess: Chess, from: Square, color: 'w' | 'b') => premoveTargets(chess, from, color).sort()

describe('destinos que se pueden preparar (geometría, no legalidad)', () => {
  it('peón: uno o dos desde la salida y las dos diagonales, aunque no haya qué capturar', () => {
    expect(targets(start(), 'e2', 'w')).toEqual(['d3', 'e3', 'e4', 'f3'])
    expect(targets(start(), 'e7', 'b')).toEqual(['d6', 'e5', 'e6', 'f6'])
    expect(targets(new Chess('4k3/8/8/8/8/4P3/8/4K3 w - - 0 1'), 'e3', 'w')).toEqual(['d4', 'e4', 'f4'])
  })

  it('piezas de recorrido: atraviesan lo que haya y pueden acabar en una pieza propia (recaptura)', () => {
    const t = targets(start(), 'a1', 'w')
    expect(t).toContain('a8')
    expect(t).toContain('a2')
    expect(t).toContain('h1')
    expect(t).toHaveLength(14)
    expect(targets(start(), 'c1', 'w')).toEqual(['a3', 'b2', 'd2', 'e3', 'f4', 'g5', 'h6'])
    expect(targets(start(), 'd1', 'w')).toHaveLength(21)
    expect(targets(start(), 'b1', 'w')).toEqual(['a3', 'c3', 'd2'])
  })

  it('rey: una casilla, y el enroque solo desde su sitio con la torre en el suyo', () => {
    expect(targets(start(), 'e1', 'w')).toEqual(['c1', 'd1', 'd2', 'e2', 'f1', 'f2', 'g1'])
    expect(targets(start(), 'e8', 'b')).toContain('g8')
    const sinTorres = new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1')
    expect(targets(sinTorres, 'e1', 'w')).toEqual(['d1', 'd2', 'e2', 'f1', 'f2'])
  })

  it('una casilla vacía o una pieza del rival no tienen destinos', () => {
    expect(targets(start(), 'e4', 'w')).toEqual([])
    expect(targets(start(), 'e7', 'w')).toEqual([])
  })
})

describe('preparar, cambiar y cancelar', () => {
  it('origen y destino: queda preparada y sin origen suelto', () => {
    expect(taps(start(), 'b', 'e7')).toEqual({ origin: 'e7', premove: null })
    expect(taps(start(), 'b', 'e7', 'e5')).toEqual({ origin: null, premove: { from: 'e7', to: 'e5' } })
  })

  it('tocar el mismo origen la cancela, antes y después de elegir destino', () => {
    expect(taps(start(), 'b', 'e7', 'e7')).toEqual(NO_PREMOVE)
    expect(taps(start(), 'b', 'e7', 'e5', 'e7')).toEqual(NO_PREMOVE)
  })

  it('tocar otra casilla vacía la cancela', () => {
    expect(taps(start(), 'b', 'e7', 'e5', 'h4')).toEqual(NO_PREMOVE)
    expect(taps(start(), 'b', 'e7', 'h4')).toEqual(NO_PREMOVE)
  })

  it('solo hay una: empezar otra quita la anterior', () => {
    expect(taps(start(), 'b', 'e7', 'e5', 'd7')).toEqual({ origin: 'd7', premove: null })
    expect(taps(start(), 'b', 'e7', 'e5', 'd7', 'd5')).toEqual({ origin: null, premove: { from: 'd7', to: 'd5' } })
  })

  it('el destino puede estar ocupado por una pieza propia', () => {
    expect(taps(start(), 'w', 'f1', 'e2')).toEqual({ origin: null, premove: { from: 'f1', to: 'e2' } })
  })

  it('una pieza propia fuera del alcance pasa a ser el origen', () => {
    expect(taps(start(), 'w', 'f1', 'b1')).toEqual({ origin: 'b1', premove: null })
  })

  it('arrastrar: empieza limpio; soltar en destino prepara, fuera o donde no llega cancela', () => {
    const chess = start()
    const s = dragPremove('e7')
    expect(s).toEqual({ origin: 'e7', premove: null })
    expect(dropPremove(s, 'e7', 'e5', chess, 'b')).toEqual({ origin: null, premove: { from: 'e7', to: 'e5' } })
    expect(dropPremove(s, 'e7', 'e7', chess, 'b')).toEqual(s)
    expect(dropPremove(s, 'e7', null, chess, 'b')).toEqual(NO_PREMOVE)
    expect(dropPremove(s, 'e7', 'a1', chess, 'b')).toEqual(NO_PREMOVE)
  })
})

describe('ejecutar al llegar la jugada del rival', () => {
  it('si es legal devuelve su SAN; si no, nada', () => {
    const chess = start()
    expect(resolvePremove(chess, { from: 'e2', to: 'e4' })).toBe('e4')
    expect(resolvePremove(chess, { from: 'e2', to: 'd3' })).toBeNull()
    expect(resolvePremove(chess, { from: 'f1', to: 'c4' })).toBeNull()
    expect(chess.history()).toEqual([]) // no toca la partida
  })

  it('recaptura y enroque', () => {
    const chess = start()
    for (const m of ['e4', 'd5', 'Nf3', 'dxe4']) chess.move(m)
    expect(resolvePremove(chess, { from: 'f3', to: 'e5' })).toBe('Ne5')
    const corto = new Chess('4k3/8/8/8/8/8/8/4K2R w K - 0 1')
    expect(resolvePremove(corto, { from: 'e1', to: 'g1' })).toBe('O-O')
  })

  it('coronación preparada: siempre dama', () => {
    const chess = new Chess('8/P6k/8/8/8/8/8/4K3 w - - 0 1')
    expect(resolvePremove(chess, { from: 'a7', to: 'a8' })).toBe('a8=Q')
  })
})
