import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry } from '../../../src/games/chess/logic'

const h = vi.hoisted(() => ({
  analyze: vi.fn(),
  users: vi.fn(),
  unUsers: vi.fn(),
}))
vi.mock('../../../src/games/chess/analysis/analyze', () => ({ analyzeGame: h.analyze }))
vi.mock('../../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([
      { uid: 'ana', name: 'Ana' },
      { uid: 'beto', name: 'Beto' },
    ])
    return h.unUsers
  },
}))

import { mountAnalysis } from '../../../src/ui/screens/analysis'

const mv = (san: string): Entry => ({ t: 'move', san, spent: 1000 })
const match = { game: 'chess', players: ['ana', 'beto'], options: { time: '3+2' }, status: 'applied' }

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
const AFTER_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
const result = () => ({
  moves: [
    { san: 'e4', uci: 'e2e4', color: 'white', fenBefore: START, fenAfter: AFTER_E4, mark: 'brilliant', best: 'e2e4', evalAfter: 30 },
    { san: 'e5', uci: 'e7e5', color: 'black', fenBefore: AFTER_E4, fenAfter: AFTER_E5, mark: 'blunder', best: 'c7c5', evalAfter: 600 },
  ],
  accuracy: { white: 90, black: 40 },
})

const flush = async () => {
  // los import() dinámicos de la pantalla tardan más de un microtask
  await new Promise((r) => setTimeout(r, 150))
}

describe('pantalla de análisis', () => {
  let c: HTMLElement
  const engine = { analyse: vi.fn(), destroy: vi.fn() }
  const mount = (loadEntries: () => Promise<Entry[]>, m: unknown = match) =>
    mountAnalysis(c, {
      matchId: 'm1',
      uid: 'beto',
      engineFactory: () => engine,
      loadEntries,
      loadMatch: () => Promise.resolve(m as never),
    })
  beforeEach(() => {
    h.analyze.mockReset()
    engine.destroy.mockReset()
    c = document.createElement('div')
    document.body.replaceChildren(c)
  })
  afterEach(() => document.body.replaceChildren())

  it('muestra el progreso y luego la lista con las marcas y el resumen', async () => {
    let fin!: (r: unknown) => void
    h.analyze.mockImplementation((_s, _e, onProgress) => {
      onProgress(1, 3)
      return new Promise((r) => (fin = r))
    })
    const view = mount(() => Promise.resolve([mv('e4'), mv('e5')]))
    await vi.waitFor(() => expect(c.textContent).toContain('Analizando… 1/3'))
    fin(result())
    await flush()
    expect(c.textContent).not.toContain('Analizando')
    const items = [...c.querySelectorAll('.an-move')]
    expect(items.map((i) => i.textContent)).toEqual(['e4!!', 'e5??'])
    expect(c.textContent).toContain('Precisión: 90 % · 1 brillante')
    expect(c.textContent).toContain('Precisión: 40 % · 1 grave')
    expect(c.textContent).toContain('Blitz 3+2')
    expect(c.textContent).toContain('Ana')
    view.destroy()
  })

  it('← → cambia la posición del tablero y empieza en la inicial', async () => {
    h.analyze.mockResolvedValue(result())
    const view = mount(() => Promise.resolve([mv('e4'), mv('e5')]))
    await flush()
    const piece = (sq: string) => c.querySelector(`[data-square="${sq}"] .chess-piece`)!.textContent
    expect(piece('e2')).not.toBe('')
    expect(piece('e4')).toBe('')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(piece('e4')).not.toBe('')
    expect(piece('e2')).toBe('')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    expect(piece('e4')).toBe('')
    view.destroy()
  })

  it('la barra de ventaja sigue la evaluación y la flecha sale en el error', async () => {
    h.analyze.mockResolvedValue(result())
    const view = mount(() => Promise.resolve([mv('e4'), mv('e5')]))
    await flush()
    const bar = c.querySelector('.an-eval-fill') as HTMLElement
    expect(bar.style.height).toBe('50%')
    ;(c.querySelectorAll('.an-move')[1] as HTMLElement).click()
    expect(c.querySelector('.an-best-arrow .chess-arrow')).not.toBeNull()
    expect(c.querySelector('.an-best-arrow .chess-arrow')!.getAttribute('data-to')).toBe('c5')
    expect(parseFloat(bar.style.height)).toBeGreaterThan(80)
    ;(c.querySelectorAll('.an-move')[0] as HTMLElement).click()
    expect(c.querySelector('.an-best-arrow .chess-arrow')).toBeNull()
    view.destroy()
  })

  it('si no se puede cargar la partida, muestra el error y Volver', async () => {
    const view = mount(() => Promise.reject(new Error('x')))
    await flush()
    expect(c.textContent).toContain('No se ha podido cargar la partida')
    expect(c.textContent).toContain('Volver')
    expect(h.analyze).not.toHaveBeenCalled()
    view.destroy()
  })

  it.each([
    ['partida en curso', { ...match, status: 'active' }],
    ['otro juego', { ...match, game: 'airhockey' }],
    ['partida ajena', { ...match, players: ['x', 'y'] }],
  ])('no analiza: %s (sin motor ni jugadas)', async (_n, m) => {
    const loadEntries = vi.fn().mockResolvedValue([mv('e4')])
    const factory = vi.fn(() => engine)
    const view = mountAnalysis(c, { matchId: 'm1', uid: 'beto', engineFactory: factory, loadEntries, loadMatch: () => Promise.resolve(m as never) })
    await flush()
    expect(c.textContent).toContain('No se ha podido cargar la partida')
    expect(factory).not.toHaveBeenCalled()
    expect(loadEntries).not.toHaveBeenCalled()
    expect(h.analyze).not.toHaveBeenCalled()
    view.destroy()
  })

  it('muestra los números de jugada, destruye el motor al terminar y voltea la barra con negras', async () => {
    h.analyze.mockResolvedValue(result())
    const view = mount(() => Promise.resolve([mv('e4'), mv('e5')]))
    await flush()
    expect([...c.querySelectorAll('.an-num')].map((n) => n.textContent)).toEqual(['1.', ''])
    expect(engine.destroy).toHaveBeenCalledTimes(1)
    expect(c.querySelector('.an-eval')!.classList.contains('is-flipped')).toBe(true)
    view.destroy()
  })

  it('las flechas del teclado no actúan sobre un campo de texto y llaman a preventDefault', async () => {
    h.analyze.mockResolvedValue(result())
    const view = mount(() => Promise.resolve([mv('e4'), mv('e5')]))
    await flush()
    const input = document.body.appendChild(document.createElement('input'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(c.querySelector('.an-move.is-current')).toBeNull()
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })
    document.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(c.querySelector('.an-move.is-current')).not.toBeNull()
    view.destroy()
  })

  it('destroy a mitad aborta, termina el motor y no hay errores tardíos', async () => {
    let signal!: AbortSignal
    let fallar!: (e: unknown) => void
    h.analyze.mockImplementation((_s, _e, _p, sg) => {
      signal = sg
      return new Promise((_r, rej) => (fallar = rej))
    })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = mount(() => Promise.resolve([mv('e4')]))
    await flush()
    view.destroy()
    expect(signal.aborted).toBe(true)
    expect(engine.destroy).toHaveBeenCalled()
    fallar(new DOMException('x', 'AbortError'))
    await flush()
    expect(c.textContent).not.toContain('No se ha podido')
    expect(err).not.toHaveBeenCalled()
    err.mockRestore()
  })

  it('una partida de 1 jugada terminada por rendición se muestra sin romper', async () => {
    h.analyze.mockResolvedValue({
      moves: [{ ...result().moves[0], mark: null }],
      accuracy: { white: 100, black: 100 },
    })
    const view = mount(() => Promise.resolve([mv('e4'), { t: 'resign', by: 'white' }]))
    await flush()
    expect(c.querySelectorAll('.an-move')).toHaveLength(1)
    expect(c.textContent).toContain('Tu rival se ha rendido')
    view.destroy()
  })

  it('una partida sin jugadas no rompe', async () => {
    h.analyze.mockResolvedValue({ moves: [], accuracy: { white: 100, black: 100 } })
    const view = mount(() => Promise.resolve([{ t: 'resign', by: 'white' }]))
    await flush()
    expect(c.querySelectorAll('.an-move')).toHaveLength(0)
    expect(c.querySelector('.chess-board')).not.toBeNull()
    view.destroy()
  })
})
