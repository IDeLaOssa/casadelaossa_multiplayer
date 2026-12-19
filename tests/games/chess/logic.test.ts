import { describe, expect, it } from 'vitest'
import { capturedBy, drawAgreed, materialDiff, rebuild, replay, toMatchResult, type Entry } from '../../../src/games/chess/logic'

const mv = (san: string, by: 'white' | 'black', spent = 1_000): Entry => ({ t: 'move', san, spent, by })

describe('replay', () => {
  it('mate del loco', () => {
    const s = replay(['f3', 'e5', 'g4', 'Qh4'])
    expect(s.outcome).toEqual({ winner: 'black', reason: 'checkmate' })
  })
  it('turno', () => {
    expect(replay(['e4']).turn).toBe('black')
    expect(replay([]).turn).toBe('white')
  })
  it('jugada ilegal lanza', () => {
    expect(() => replay(['e5'])).toThrow()
  })
  it('ahogado desde FEN', () => {
    expect(replay([], '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').outcome).toEqual({ winner: 'draw', reason: 'stalemate' })
  })
  it('material insuficiente', () => {
    expect(replay(['Kxb2'], '8/8/8/8/8/8/1r6/K6k w - - 0 1').outcome).toEqual({ winner: 'draw', reason: 'insufficient' })
  })
  it('triple repetición', () => {
    const s = replay(['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'])
    expect(s.outcome).toEqual({ winner: 'draw', reason: 'repetition' })
  })
  it('regla de 50 movimientos', () => {
    const s = replay(['Rb1'], '7k/8/8/8/8/8/8/R6K w - - 99 80')
    expect(s.outcome).toEqual({ winner: 'draw', reason: 'fifty-move' })
  })
  it('partida en curso sin resultado', () => {
    expect(replay(['e4', 'e5']).outcome).toBeNull()
  })
})

describe('drawAgreed', () => {
  it('oferta y aceptación', () => {
    expect(drawAgreed([{ t: 'offer-draw' }, { t: 'accept-draw' }])).toBe(true)
  })
  it('sin oferta previa no hay tablas', () => {
    expect(drawAgreed([{ t: 'accept-draw' }])).toBe(false)
  })
  it('no puede aceptar su propia oferta', () => {
    expect(drawAgreed([{ t: 'offer-draw', by: 'white' }, { t: 'accept-draw', by: 'white' }])).toBe(false)
    expect(drawAgreed([{ t: 'offer-draw', by: 'white' }, { t: 'accept-draw', by: 'black' }])).toBe(true)
  })
  it('rechazo y jugada anulan la oferta', () => {
    expect(drawAgreed([{ t: 'offer-draw' }, { t: 'decline-draw' }, { t: 'accept-draw' }])).toBe(false)
    expect(drawAgreed([{ t: 'offer-draw', by: 'white' }, mv('e4', 'white'), { t: 'accept-draw', by: 'black' }])).toBe(false)
  })
})

describe('rebuild', () => {
  it('reconstruye tablero y relojes desde los mensajes', () => {
    const s = rebuild([mv('e4', 'white', 10_000), mv('e5', 'black', 15_000)])
    expect(s.sans).toEqual(['e4', 'e5'])
    expect(s.turn).toBe('white')
    expect(s.clock).toEqual({ white: 293_000, black: 288_000 })
    expect(s.lastMove).toEqual({ from: 'e7', to: 'e5' })
    expect(s.outcome).toBeNull()
  })
  it('ignora jugadas ilegales, fuera de turno o malformadas', () => {
    const s = rebuild([mv('e5', 'white'), mv('e4', 'black'), { t: 'move', san: 'e4', spent: -5, by: 'white' } as Entry, { t: 'x', by: 'white' } as unknown as Entry, mv('e4', 'white')])
    expect(s.sans).toEqual(['e4'])
  })
  it('mate termina la partida y se ignoran mensajes posteriores', () => {
    const s = rebuild([mv('f3', 'white'), mv('e5', 'black'), mv('g4', 'white'), mv('Qh4', 'black'), { t: 'resign', by: 'black' }])
    expect(s.outcome).toEqual({ winner: 'black', reason: 'checkmate' })
  })
  it('rendirse: pierde quien lo envía', () => {
    expect(rebuild([mv('e4', 'white'), { t: 'resign', by: 'white' }]).outcome).toEqual({ winner: 'black', reason: 'resign' })
  })
  it('tablas acordadas', () => {
    const s = rebuild([mv('e4', 'white'), { t: 'offer-draw', by: 'black' }, { t: 'accept-draw', by: 'white' }])
    expect(s.outcome).toEqual({ winner: 'draw', reason: 'agreed' })
  })
  it('oferta pendiente visible y anulada al mover', () => {
    expect(rebuild([{ t: 'offer-draw', by: 'white' }]).pendingOffer).toBe('white')
    expect(rebuild([{ t: 'offer-draw', by: 'white' }, mv('e4', 'white')]).pendingOffer).toBeNull()
    expect(rebuild([{ t: 'offer-draw', by: 'white' }, { t: 'decline-draw', by: 'black' }]).pendingOffer).toBeNull()
  })
  it('bandera: pierde el lado que se quedó sin tiempo', () => {
    expect(rebuild([mv('e4', 'white'), { t: 'flag', side: 'black', by: 'white' }]).outcome).toEqual({ winner: 'white', reason: 'timeout' })
    // la puede enviar el propio afectado
    expect(rebuild([{ t: 'flag', side: 'white', by: 'white' }]).outcome).toEqual({ winner: 'black', reason: 'timeout' })
  })
  it('bandera del lado que no mueve se ignora (movió a tiempo)', () => {
    expect(rebuild([mv('e4', 'white'), { t: 'flag', side: 'white', by: 'black' }]).outcome).toBeNull()
  })
  it('bandera con rival sin material para mate = tablas', () => {
    // a las blancas se les acaba el tiempo; las negras solo tienen rey → tablas
    expect(rebuild([{ t: 'flag', side: 'white', by: 'black' }], '4k3/8/8/8/8/8/8/R3K3 w - - 0 1').outcome)
      .toEqual({ winner: 'draw', reason: 'timeout' })
    // negras con dama: ganan
    const fen = '4k2q/8/8/8/8/8/8/3NK3 w - - 0 1'
    expect(rebuild([{ t: 'flag', side: 'white', by: 'black' }], fen).outcome).toEqual({ winner: 'black', reason: 'timeout' })
    // a las negras se les acaba; blancas con rey + caballo → tablas
    expect(rebuild([mv('Kd2', 'white'), { t: 'flag', side: 'black', by: 'black' }], fen).outcome)
      .toEqual({ winner: 'draw', reason: 'timeout' })
  })
  it('jugada que agota el reloj cuenta como derrota por tiempo', () => {
    const s = rebuild([mv('e4', 'white', 300_001)])
    expect(s.outcome).toEqual({ winner: 'black', reason: 'timeout' })
  })
})

describe('toMatchResult', () => {
  it('mismo resultado desde cada perspectiva', () => {
    expect(toMatchResult({ winner: 'black', reason: 'checkmate' }, 'black')).toEqual({ winner: 'me', reason: 'normal', score: 'Jaque mate' })
    expect(toMatchResult({ winner: 'black', reason: 'checkmate' }, 'white')).toEqual({ winner: 'opponent', reason: 'normal', score: 'Jaque mate' })
    expect(toMatchResult({ winner: 'draw', reason: 'stalemate' }, 'white')).toEqual({ winner: 'draw', reason: 'normal', score: 'Tablas por ahogado' })
    expect(toMatchResult({ winner: 'white', reason: 'resign' }, 'white')).toEqual({ winner: 'me', reason: 'resign' })
    expect(toMatchResult({ winner: 'draw', reason: 'timeout' }, 'black')).toEqual({ winner: 'draw', reason: 'timeout' })
  })
})

describe('capturas y material', () => {
  const fenDe = (sans: string[]) => replay(sans).chess.fen()
  const valor = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as const
  const suma = (l: (keyof typeof valor)[]) => l.reduce((a, t) => a + valor[t], 0)
  const promo = ['e4', 'd5', 'exd5', 'c6', 'dxc6', 'Nf6', 'cxb7', 'Nc6', 'bxa8=Q']

  it('capturedBy cuenta lo que ha capturado cada color', () => {
    const sans = ['e4', 'd5', 'exd5', 'Qxd5']
    expect(capturedBy(sans)).toEqual({ white: ['p'], black: ['p'] })
    expect(materialDiff(fenDe(sans))).toBe(0)
  })

  it('materialDiff es negativo si las blancas pierden la dama', () => {
    const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7+', 'Kxf7']
    expect(capturedBy(sans)).toEqual({ white: ['p'], black: ['q'] })
    expect(materialDiff(fenDe(sans))).toBe(-8)
  })

  it('ordena las piezas capturadas p, n, b, r, q', () => {
    // blancas capturan caballo, peón y dama; deben salir p, n, q
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Nxe5', 'Nxe5', 'd4', 'Nc6', 'd5', 'Nb8', 'Qh5', 'Qe7', 'Qxf7+', 'Qxf7']
    const c = capturedBy(sans)
    expect(c.white).toEqual(['p', 'p'])
    expect(c.black).toEqual(['n', 'q'])
  })

  it('una dama de promoción capturada cuenta como dama y el material cuadra', () => {
    const sans = [...promo, 'Qd7', 'Qxc6', 'Qxc6']
    const c = capturedBy(sans)
    expect(c.black).toEqual(['q'])
    expect(c.white).toEqual(['p', 'p', 'p', 'n', 'r'])
    // material del tablero: las negras pierden 11 (3p+n+r); las blancas solo el peón que promocionó
    expect(suma(c.white)).toBe(11)
    expect(materialDiff(fenDe(sans))).toBe(10)
  })

  it('una dama de promoción viva no se cuenta como captura del rival', () => {
    expect(capturedBy(promo).black).toEqual([])
    expect(materialDiff(fenDe(promo))).toBeGreaterThan(0)
  })
})
