import { describe, expect, it } from 'vitest'
import { createArrowLayer, toggleMark, type Mark } from '../../../src/games/chess/arrows'

describe('toggleMark', () => {
  it('añade una marca nueva y la quita al repetirla', () => {
    const a: Mark = { kind: 'arrow', from: 'e2', to: 'e4' }
    const una = toggleMark([], a)
    expect(una).toEqual([a])
    expect(toggleMark(una, { ...a })).toEqual([])
  })

  it('flecha y círculo distintos conviven; flechas invertidas son distintas', () => {
    let m: Mark[] = []
    m = toggleMark(m, { kind: 'arrow', from: 'e2', to: 'e4' })
    m = toggleMark(m, { kind: 'arrow', from: 'e4', to: 'e2' })
    m = toggleMark(m, { kind: 'circle', sq: 'e4' })
    expect(m).toHaveLength(3)
    m = toggleMark(m, { kind: 'circle', sq: 'e4' })
    expect(m).toHaveLength(2)
  })

  it('no modifica la lista original', () => {
    const orig: Mark[] = []
    toggleMark(orig, { kind: 'circle', sq: 'a1' })
    expect(orig).toEqual([])
  })
})

describe('createArrowLayer', () => {
  const crea = (o: 'white' | 'black') => {
    const board = document.createElement('div')
    document.body.append(board)
    return { board, layer: createArrowLayer(board, o) }
  }

  it('crea un SVG sin eventos de puntero dentro del tablero', () => {
    const { board, layer } = crea('white')
    expect(layer.el.parentElement).toBe(board)
    expect(layer.el.style.pointerEvents).toBe('none')
    layer.destroy()
    expect(board.querySelector('svg')).toBeNull()
  })

  it('pinta flechas y círculos con el centro de las casillas (blancas abajo)', () => {
    const { layer } = crea('white')
    layer.set([{ kind: 'arrow', from: 'e2', to: 'e4' }, { kind: 'circle', sq: 'a8' }])
    const flecha = layer.el.querySelector<SVGElement>('.chess-arrow')!
    expect(flecha.dataset.from).toBe('e2')
    expect(flecha.dataset.to).toBe('e4')
    const linea = flecha.querySelector('line')!
    // e = columna 4 → x 4.5; rango 2 → fila 6 → y 6.5; rango 4 → fila 4 → y 4.5
    expect(Number(linea.getAttribute('x1'))).toBeCloseTo(4.5)
    expect(Number(linea.getAttribute('y1'))).toBeCloseTo(6.5)
    expect(Number(linea.getAttribute('y2'))).toBeGreaterThan(4.5)
    const c = layer.el.querySelector('.chess-circle')!
    expect(c.getAttribute('cx')).toBe('0.5')
    expect(c.getAttribute('cy')).toBe('0.5')
  })

  it('con negras abajo el tablero va girado', () => {
    const { layer } = crea('black')
    layer.set([{ kind: 'circle', sq: 'a8' }, { kind: 'arrow', from: 'e2', to: 'e4' }])
    const c = layer.el.querySelector('.chess-circle')!
    expect(c.getAttribute('cx')).toBe('7.5')
    expect(c.getAttribute('cy')).toBe('7.5')
    const linea = layer.el.querySelector('.chess-arrow line')!
    expect(Number(linea.getAttribute('x1'))).toBeCloseTo(3.5)
    expect(Number(linea.getAttribute('y1'))).toBeCloseTo(1.5)
  })

  it('set([]) borra todo y set repinta sin acumular', () => {
    const { layer } = crea('white')
    layer.set([{ kind: 'circle', sq: 'a1' }])
    layer.set([{ kind: 'circle', sq: 'b1' }])
    expect(layer.el.querySelectorAll('.chess-circle')).toHaveLength(1)
    layer.set([])
    expect(layer.el.querySelectorAll('.chess-circle, .chess-arrow')).toHaveLength(0)
  })
})
