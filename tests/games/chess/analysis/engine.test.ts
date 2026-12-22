import { describe, expect, it, vi } from 'vitest'
import { createEngine, movetimeFor } from '../../../../src/games/chess/analysis/engine'

/** Worker falso: contesta solo a `uci` e `isready`; el resto lo emite el test. */
class FakeWorker {
  sent: string[] = []
  terminated = false
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  postMessage(cmd: string) {
    this.sent.push(cmd)
    if (cmd === 'uci') queueMicrotask(() => this.emit('id name Stockfish 19', 'uciok'))
    if (cmd === 'isready') queueMicrotask(() => this.emit('readyok'))
  }
  emit(...lines: string[]) {
    for (const l of lines) this.onmessage?.({ data: l } as MessageEvent)
  }
  terminate() {
    this.terminated = true
  }
  gos() {
    return this.sent.filter((c) => c.startsWith('go ')).length
  }
}

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const FEN2 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

function nuevo() {
  const w = new FakeWorker()
  const engine = createEngine(() => w as unknown as Worker)
  return { w, engine }
}

describe('createEngine', () => {
  it('configura el motor: uci, MultiPV 2 e isready', () => {
    const { w } = nuevo()
    expect(w.sent.slice(0, 3)).toEqual(['uci', 'setoption name MultiPV value 2', 'isready'])
  })

  it('parsea dos multipv con score cp, quedándose con la última profundidad', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    expect(w.sent).toContain(`position fen ${FEN}`)
    expect(w.sent).toContain('go movetime 300')
    w.emit(
      'info depth 1 seldepth 1 multipv 1 score cp 10 nodes 20 pv d2d4',
      'info depth 1 seldepth 1 multipv 2 score cp 5 nodes 20 pv g1f3',
      'info depth 9 seldepth 12 multipv 1 score cp 35 nodes 9000 nps 1 time 50 pv e2e4 e7e5 g1f3',
      'info depth 9 seldepth 12 multipv 2 score cp 20 upperbound nodes 9000 pv d2d4',
      'info depth 9 seldepth 12 multipv 2 score cp 22 nodes 9000 pv d2d4 d7d5',
      'bestmove e2e4 ponder e7e5',
    )
    expect(await p).toEqual([
      { uci: ['e2e4', 'e7e5', 'g1f3'], cp: 35 },
      { uci: ['d2d4', 'd7d5'], cp: 22 },
    ])
  })

  it('score mate 3 → +10 000 y mate -2 → −10 000', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    w.emit(
      'info depth 5 multipv 1 score mate 3 pv h5f7 e8e7 f7e6',
      'info depth 5 multipv 2 score mate -2 pv a2a3 d8h4',
      'bestmove h5f7',
    )
    expect((await p).map((l) => l.cp)).toEqual([10_000, -10_000])
  })

  it('posición sin jugadas (mate 0, bestmove (none)) → mate en contra', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    w.emit('info depth 0 score mate 0', 'bestmove (none)')
    expect(await p).toEqual([{ uci: [], cp: -10_000 }])
  })

  it('dos analyse seguidos se encolan: el segundo no empieza hasta el bestmove del primero', async () => {
    const { w, engine } = nuevo()
    const p1 = engine.analyse(FEN)
    const p2 = engine.analyse(FEN2)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    await new Promise((r) => setTimeout(r, 10))
    expect(w.gos()).toBe(1)
    expect(w.sent).not.toContain(`position fen ${FEN2}`)
    w.emit('info depth 3 multipv 1 score cp 30 pv e2e4', 'bestmove e2e4')
    expect(await p1).toEqual([{ uci: ['e2e4'], cp: 30 }])
    await vi.waitFor(() => expect(w.gos()).toBe(2))
    expect(w.sent).toContain(`position fen ${FEN2}`)
    w.emit('info depth 3 multipv 1 score cp -25 pv e7e5', 'bestmove e7e5')
    expect(await p2).toEqual([{ uci: ['e7e5'], cp: -25 }])
  })

  it('destroy termina el Worker y rechaza lo pendiente y lo que venga después', async () => {
    const { w, engine } = nuevo()
    const p1 = engine.analyse(FEN)
    const p2 = engine.analyse(FEN2)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    engine.destroy()
    expect(w.terminated).toBe(true)
    await expect(p1).rejects.toThrow()
    await expect(p2).rejects.toThrow()
    await expect(engine.analyse(FEN)).rejects.toThrow()
    w.emit('bestmove e2e4')
    expect(w.gos()).toBe(1)
  })

  it('si el Worker falla (p. ej. no se descarga), rechaza lo pendiente', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    w.onerror?.({ message: 'no se pudo cargar' } as ErrorEvent)
    await expect(p).rejects.toThrow()
    expect(w.terminated).toBe(true)
  })

  it('si la búsqueda se corta a medias, usa solo las líneas de la mayor profundidad que tiene las dos', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    w.emit(
      'info depth 8 multipv 1 score cp 30 pv e2e4',
      'info depth 8 multipv 2 score cp 20 pv d2d4',
      'info depth 9 multipv 1 score cp 80 pv g1f3',
    )
    w.emit('bestmove g1f3')
    expect(await p).toEqual([
      { uci: ['e2e4'], cp: 30 },
      { uci: ['d2d4'], cp: 20 },
    ])
  })

  it('si ninguna profundidad tiene las dos líneas, usa lo más profundo de cada una', async () => {
    const { w, engine } = nuevo()
    const p = engine.analyse(FEN)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    w.emit('info depth 5 multipv 1 score cp 30 pv e2e4', 'info depth 4 multipv 2 score cp 20 pv d2d4', 'bestmove e2e4')
    expect(await p).toEqual([
      { uci: ['e2e4'], cp: 30 },
      { uci: ['d2d4'], cp: 20 },
    ])
  })

  it('movetime se reduce en partidas largas, con suelo de 100 ms', async () => {
    expect(movetimeFor(41)).toBe(300)
    expect(movetimeFor(80)).toBe(300)
    expect(movetimeFor(121)).toBe(198)
    expect(movetimeFor(400)).toBe(100)
    const { w, engine } = nuevo()
    void engine.analyse(FEN, 121)
    await vi.waitFor(() => expect(w.gos()).toBe(1))
    expect(w.sent).toContain('go movetime 198')
  })
})
