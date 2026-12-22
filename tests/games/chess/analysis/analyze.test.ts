import { Chess } from 'chess.js'
import { describe, expect, it, vi } from 'vitest'
import { analyzeGame } from '../../../../src/games/chess/analysis/analyze'
import type { Engine, PvLine } from '../../../../src/games/chess/analysis/engine'

/** Motor falso: la mejor línea es la primera jugada legal y todo vale 0 salvo lo indicado. */
function motorFalso(evals: Record<string, number> = {}) {
  const fens: string[] = []
  const engine: Engine = {
    analyse: vi.fn(async (fen: string): Promise<PvLine[]> => {
      fens.push(fen)
      const m = new Chess(fen).moves({ verbose: true })
      const cp = evals[fen] ?? 0
      return m.slice(0, 2).map((x) => ({ uci: [x.lan], cp }))
    }),
    destroy: vi.fn(),
  }
  return { engine, fens }
}

const PARTIDA = ['e4', 'd5', 'exd5', 'e5', 'dxe6', 'Bd6', 'Nf3', 'Nf6', 'Bc4', 'Kf8', 'O-O', 'h6', 'e7+', 'Kg8', 'e8=Q+']

describe('analyzeGame', () => {
  it('avisa del progreso 1..n+1 y analiza cada posición una vez', async () => {
    const { engine, fens } = motorFalso()
    const progreso: [number, number][] = []
    const r = await analyzeGame(['e4', 'e5', 'Nf3'], engine, (d, t) => progreso.push([d, t]))
    expect(progreso).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]])
    expect(fens).toHaveLength(4)
    expect(r.moves.map((m) => m.uci)).toEqual(['e2e4', 'e7e5', 'g1f3'])
    expect(r.moves.map((m) => m.color)).toEqual(['white', 'black', 'white'])
    expect(r.moves[0]!.fenBefore).toBe(new Chess().fen())
    expect(r.moves[1]!.fenBefore).toBe(r.moves[0]!.fenAfter)
  })

  it('promoción y enroque en UCI', async () => {
    const { engine } = motorFalso()
    const r = await analyzeGame(PARTIDA, engine)
    const uci = (san: string) => r.moves.find((m) => m.san === san)!.uci
    expect(uci('e8=Q+')).toBe('e7e8q')
    expect(uci('O-O')).toBe('e1g1')
    expect(uci('dxe6')).toBe('d5e6')
  })

  it('0 jugadas: moves vacío y precisión 100', async () => {
    const { engine } = motorFalso()
    const r = await analyzeGame([], engine)
    expect(r).toEqual({ moves: [], accuracy: { white: 100, black: 100 } })
  })

  it('mate final: no llama al motor en la posición de mate y evalAfter es +10 000 para blancas', async () => {
    const { engine, fens } = motorFalso()
    const r = await analyzeGame(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], engine)
    expect(fens).toHaveLength(7)
    expect(r.moves.at(-1)!.evalAfter).toBe(10_000)
    expect(r.moves.at(-1)!.mark).toBeNull()
  })

  it('Dxf7# con segunda línea floja queda sin marca', async () => {
    const sans = ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']
    const c = new Chess()
    for (const s of sans.slice(0, 6)) c.move(s)
    const antesDelMate = c.fen()
    const engine: Engine = {
      analyse: async (fen) =>
        fen === antesDelMate
          ? [{ uci: ['h5f7'], cp: 10_000 }, { uci: ['h5e2'], cp: -200 }]
          : [{ uci: [new Chess(fen).moves({ verbose: true })[0]!.lan], cp: 0 }],
      destroy: () => {},
    }
    const r = await analyzeGame(sans, engine)
    expect(r.moves.at(-1)).toMatchObject({ san: 'Qxf7#', mark: null, evalAfter: 10_000 })
  })

  it('precisión por jugador, evalAfter desde las blancas y la mejor jugada', async () => {
    const c = new Chess()
    const f0 = c.fen()
    c.move('a3')
    const f1 = c.fen()
    c.move('Nc6')
    const f2 = c.fen()
    const tabla: Record<string, PvLine[]> = {
      [f0]: [{ uci: ['e2e4'], cp: 20 }, { uci: ['d2d4'], cp: 15 }],
      // Tras 1.a3 las negras (que mueven) van +300: la jugada de las blancas fue grave.
      [f1]: [{ uci: ['e7e5'], cp: 300 }, { uci: ['d7d5'], cp: 280 }],
      [f2]: [{ uci: ['e2e4'], cp: -300 }, { uci: ['d2d4'], cp: -320 }],
    }
    const engine: Engine = { analyse: async (fen) => tabla[fen]!, destroy: () => {} }
    const r = await analyzeGame(['a3', 'Nc6'], engine)
    expect(r.moves[0]).toMatchObject({ san: 'a3', mark: 'blunder', best: 'e2e4', evalAfter: -300 })
    expect(r.moves[1]).toMatchObject({ san: 'Nc6', mark: null, best: 'e7e5', evalAfter: -300 })
    expect(r.accuracy).toEqual({ white: 29, black: 100 })
  })

  it('signal.abort() a mitad rechaza con AbortError y no avisa más', async () => {
    const ctrl = new AbortController()
    let llamadas = 0
    const engine: Engine = {
      analyse: () => {
        llamadas++
        if (llamadas === 2) {
          ctrl.abort()
          return new Promise(() => {}) // el motor no contesta nunca
        }
        return Promise.resolve([{ uci: ['e2e4'], cp: 0 }])
      },
      destroy: () => {},
    }
    const progreso: number[] = []
    const p = analyzeGame(['e4', 'e5', 'Nf3'], engine, (d) => progreso.push(d), ctrl.signal)
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((r) => setTimeout(r, 10))
    expect(progreso).toEqual([1])
  })

  it('ya abortado antes de empezar: rechaza sin llamar al motor', async () => {
    const { engine } = motorFalso()
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(analyzeGame(['e4'], engine, undefined, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(engine.analyse).not.toHaveBeenCalled()
  })
})
