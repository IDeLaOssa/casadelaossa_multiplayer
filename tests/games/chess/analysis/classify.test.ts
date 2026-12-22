import { describe, expect, it } from 'vitest'
import { classifyMove, moveAccuracy, summaryText, winPercent } from '../../../../src/games/chess/analysis/classify'
import type { PvLine } from '../../../../src/games/chess/analysis/engine'

const INICIO = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const K = 0.00368208
/** cp que da una probabilidad de victoria `w` (inversa de winPercent). */
const cpDe = (w: number) => -Math.log(100 / w - 1) / K

/** Jugada distinta de la mejor que pierde `perdida` puntos desde una posición igualada. */
function conPerdida(perdida: number) {
  const before: PvLine[] = [
    { uci: ['e2e4', 'e7e5'], cp: 0 },
    { uci: ['d2d4', 'd7d5'], cp: 0 },
  ]
  // La evaluación de después es del rival: se niega.
  const after: PvLine[] = [{ uci: ['e7e5'], cp: -cpDe(50 - perdida) }]
  return classifyMove({ before, after, fenBefore: INICIO, played: 'a2a3' })
}

describe('winPercent y moveAccuracy', () => {
  it('0 cp es el 50 %; mate a favor, casi 100', () => {
    expect(winPercent(0)).toBe(50)
    expect(winPercent(10_000)).toBeGreaterThan(99)
    expect(winPercent(-10_000)).toBeLessThan(1)
  })
  it('precisión 100 sin pérdida y acotada entre 0 y 100', () => {
    expect(moveAccuracy(0)).toBeCloseTo(100, 0)
    expect(moveAccuracy(100)).toBe(0)
    expect(moveAccuracy(-5)).toBe(100)
  })
})

describe('classifyMove: pérdidas', () => {
  it('4 → sin marca; 5 → imprecisión; 10 → error; 20 → grave', () => {
    expect(conPerdida(4).mark).toBeNull()
    expect(conPerdida(5.001).mark).toBe('inaccuracy')
    expect(conPerdida(10.001).mark).toBe('mistake')
    expect(conPerdida(20.001).mark).toBe('blunder')
  })
  it('devuelve la pérdida, la pérdida en cp y la mejor jugada', () => {
    const r = conPerdida(10.001)
    expect(r.loss).toBeCloseTo(10, 2)
    expect(r.best).toBe('e2e4')
    expect(r.cpLoss).toBeGreaterThan(20)
  })
  it('la mejor jugada no pierde aunque el motor discrepe un poco después', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 30 }, { uci: ['d2d4'], cp: 25 }],
      after: [{ uci: ['e7e5'], cp: 10 }],
      fenBefore: INICIO,
      played: 'e2e4',
    })
    expect(r).toEqual({ mark: null, loss: 0, cpLoss: 0, best: 'e2e4' })
  })
  it('dejarse mate es grave (score mate)', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 0 }, { uci: ['d2d4'], cp: 0 }],
      after: [{ uci: ['d8h4'], cp: 10_000 }],
      fenBefore: INICIO,
      played: 'g2g4',
    })
    expect(r.mark).toBe('blunder')
  })
})

describe('classifyMove: genial', () => {
  it('la única buena: mejor +100 y segunda −100', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 100 }, { uci: ['d2d4'], cp: -100 }],
      after: [{ uci: ['e7e5'], cp: -100 }],
      fenBefore: INICIO,
      played: 'e2e4',
    })
    expect(r.mark).toBe('great')
  })
  it('no es genial si la segunda sigue ganando (+350)', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 600 }, { uci: ['d2d4'], cp: 350 }],
      after: [{ uci: ['e7e5'], cp: -600 }],
      fenBefore: INICIO,
      played: 'e2e4',
    })
    expect(r.mark).toBeNull()
  })
  it('no es genial si se jugó otra jugada casi tan buena que no era la mejor', () => {
    const r = classifyMove({
      before: [{ uci: ['d2d4'], cp: 100 }, { uci: ['b1c3'], cp: 95 }, { uci: ['e2e4'], cp: -300 }],
      after: [{ uci: ['e7e5'], cp: -95 }],
      fenBefore: INICIO,
      played: 'b1c3',
    })
    expect(r.mark).toBeNull()
  })
  it('cambia el resultado esperado: la mejor gana (+210) y la segunda solo tablas (+150)', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 210 }, { uci: ['d2d4'], cp: 150 }],
      after: [{ uci: ['e7e5'], cp: -210 }],
      fenBefore: INICIO,
      played: 'e2e4',
    })
    expect(r.mark).toBe('great')
  })
  it('mismo resultado esperado y poca diferencia → sin marca (tablas +50 / −90)', () => {
    const r = classifyMove({
      before: [{ uci: ['e2e4'], cp: 50 }, { uci: ['d2d4'], cp: -90 }],
      after: [{ uci: ['e7e5'], cp: -50 }],
      fenBefore: INICIO,
      played: 'e2e4',
    })
    expect(r.mark).toBeNull()
  })
  it('tablas → pierde es genial (−10 / −220); sin cambio de resultado ni diferencia no (−190 / −199)', () => {
    const base = { after: [{ uci: ['e7e5'], cp: 10 }], fenBefore: INICIO, played: 'e2e4' }
    expect(classifyMove({ ...base, before: [{ uci: ['e2e4'], cp: -10 }, { uci: ['d2d4'], cp: -220 }] }).mark).toBe('great')
    expect(classifyMove({ ...base, before: [{ uci: ['e2e4'], cp: -190 }, { uci: ['d2d4'], cp: -199 }] }).mark).toBeNull()
  })
  it('cambio de resultado exige 50 cp de diferencia: −190/−201 no; +210/+150 y −190/−240 sí', () => {
    const base = { after: [{ uci: ['e7e5'], cp: 0 }], fenBefore: INICIO, played: 'e2e4' }
    const marca = (a: number, b: number) => classifyMove({ ...base, before: [{ uci: ['e2e4'], cp: a }, { uci: ['d2d4'], cp: b }] }).mark
    expect(marca(-190, -201)).toBeNull() // cruza el borde con 11 cp
    expect(marca(-190, -240)).toBe('great') // 50 cp cruzando el borde
    expect(marca(210, 150)).toBe('great')
  })
  it('no es genial con una sola jugada legal', () => {
    const r = classifyMove({
      before: [{ uci: ['h1g2'], cp: 0 }, { uci: ['h1g1'], cp: -500 }],
      after: [{ uci: [], cp: 0 }],
      fenBefore: '7k/8/8/8/8/8/6q1/7K w - - 0 1',
      played: 'h1g2',
    })
    expect(r.mark).toBeNull()
  })
})

describe('classifyMove: jaque mate', () => {
  // Mate del pastor: 4.Dxf7# con una segunda línea muy inferior.
  const PASTOR = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'
  it('dar mate no es genial (aunque la segunda sea mucho peor)', () => {
    const r = classifyMove({
      before: [{ uci: ['h5f7'], cp: 10_000 }, { uci: ['h5e2'], cp: -200 }],
      after: [{ uci: [], cp: -10_000 }],
      fenBefore: PASTOR,
      played: 'h5f7',
    })
    expect(r.mark).toBeNull()
    expect(r.loss).toBe(0)
  })
})

describe('classifyMove: brillante', () => {
  // Sacrificio griego: Axh7+ Rxh7 Cg5+ Rg8 Dh5.
  const GRIEGO = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 7'
  const conAntes = (cp: number) =>
    classifyMove({
      before: [
        { uci: ['d3h7', 'g8h7', 'f3g5', 'h7g8', 'd1h5'], cp },
        { uci: ['e1g1'], cp: cp - 100 },
      ],
      after: [{ uci: ['g8h7', 'f3g5', 'h7g8', 'd1h5'], cp: -cp }],
      fenBefore: GRIEGO,
      played: 'd3h7',
    })
  it('sacrificio de alfil que el motor da como mejor', () => {
    expect(conAntes(150).mark).toBe('brilliant')
  })
  it('no es brillante si ya se ganaba por mucho (+600)', () => {
    expect(conAntes(600).mark).toBeNull()
  })
  it('no es brillante si la posición queda perdida', () => {
    const r = classifyMove({
      before: [{ uci: ['d3h7'], cp: -100 }, { uci: ['e1g1'], cp: -300 }],
      after: [{ uci: ['g8h7', 'f3g5', 'h7g8', 'd1h5'], cp: 100 }],
      fenBefore: GRIEGO,
      played: 'd3h7',
    })
    expect(r.mark).not.toBe('brilliant')
  })
  it('un cambio igualado no es sacrificio', () => {
    // Cxd4 cxd4: caballo por caballo.
    const r = classifyMove({
      before: [{ uci: ['f3d4', 'c5d4'], cp: 0 }, { uci: ['a2a3'], cp: -200 }],
      after: [{ uci: ['c5d4'], cp: 0 }],
      fenBefore: 'rnbqkb1r/pp1ppppp/8/2p5/3n4/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 3',
      played: 'f3d4',
    })
    expect(r.mark).toBe('great')
  })
})

describe('summaryText', () => {
  it('conteos > 0 con singular y plural en orden', () => {
    expect(summaryText(['brilliant', 'great', 'great', 'blunder', null], 84)).toBe(
      'Precisión: 84 % · 1 brillante · 2 geniales · 1 grave',
    )
  })
  it('imprecisiones, errores y graves en plural; sin marcas solo la precisión', () => {
    expect(summaryText(['inaccuracy', 'inaccuracy', 'mistake', 'mistake', 'blunder', 'blunder'], 50)).toBe(
      'Precisión: 50 % · 2 imprecisiones · 2 errores · 2 graves',
    )
    expect(summaryText(['inaccuracy', 'mistake'], 90)).toBe('Precisión: 90 % · 1 imprecisión · 1 error')
    expect(summaryText([], 100)).toBe('Precisión: 100 %')
  })
})
