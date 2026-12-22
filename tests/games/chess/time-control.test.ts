import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chessModule } from '../../../src/games/chess'
import { initialState, rebuild, replay, type Entry } from '../../../src/games/chess/logic'
import { TIME_CONTROLS, resolveTimeControl } from '../../../src/games/chess/time-control'
import { createLocalSession } from '../../../src/games/local-session'
import { shownChoice } from '../../../src/ui/components/option-summary'

const bala = TIME_CONTROLS.find((t) => t.id === '1+1')!
const blitz = TIME_CONTROLS.find((t) => t.id === '3+2')!

describe('resolveTimeControl', () => {
  it('traduce cada ritmo a milisegundos', () => {
    expect(resolveTimeControl({ time: '1+1' })).toMatchObject({ initialMs: 60_000, incrementMs: 1_000, label: 'Bala 1+1' })
    expect(resolveTimeControl({ time: '3+2' })).toMatchObject({ initialMs: 180_000, incrementMs: 2_000, label: 'Blitz 3+2' })
    expect(resolveTimeControl({ time: '10+5' })).toMatchObject({ initialMs: 600_000, incrementMs: 5_000, label: 'Rápida 10+5' })
    expect(resolveTimeControl({ time: '5+3' })).toMatchObject({ initialMs: 300_000, incrementMs: 3_000, label: '5+3 · el de siempre' })
  })
  it('sin valor o desconocido, 5+3', () => {
    expect(resolveTimeControl().id).toBe('5+3')
    expect(resolveTimeControl({}).initialMs).toBe(300_000)
    expect(resolveTimeControl({ time: 'x' }).incrementMs).toBe(3_000)
  })
})

describe('reloj según el ritmo', () => {
  it('initialState usa el ritmo dado', () => {
    expect(initialState(undefined, bala).clock).toEqual({ white: 60_000, black: 60_000 })
    expect(initialState().clock).toEqual({ white: 300_000, black: 300_000 })
  })
  it('el incremento es el del ritmo', () => {
    const e: Entry = { t: 'move', san: 'e4', spent: 1_000, by: 'white' }
    expect(rebuild([e], undefined, blitz).clock.white).toBe(180_000 - 1_000 + 2_000)
    expect(rebuild([e]).clock.white).toBe(300_000 - 1_000 + 3_000)
    expect(replay(['e4'], undefined, bala).clock.white).toBe(61_000)
  })
})

describe('opción del módulo', () => {
  it('el primero es 5+3', () => {
    const o = chessModule.options![0]!
    expect(o).toMatchObject({ key: 'time', display: 'select' })
    expect(o.choices.map((c) => c.value)).toEqual(['5+3', '1+1', '3+2', '10+5'])
  })
  it('el resumen muestra la etiqueta del ritmo (y 5+3 por defecto)', () => {
    expect(shownChoice('chess', { time: '1+1' })?.label).toBe('Bala 1+1')
    expect(shownChoice('chess', undefined)?.label).toBe('5+3 · el de siempre')
  })
  it('solo la opción con summary se resume: el portero del fútbol sala no sale suelto', () => {
    expect(chessModule.options![0]!.summary).toBe(true)
    expect(shownChoice('futsal', { keeper: 'easy' })).toBeNull()
  })
})

describe('montaje', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })
  const montar = (options?: Record<string, string>) => {
    const pair = createLocalSession(chessModule, { sync: true, options })
    const el = document.createElement('div')
    document.body.append(el)
    chessModule.mount(el, pair.host)
    return el
  }
  it('muestra el reloj y la etiqueta del ritmo', () => {
    const el = montar({ time: '10+5' })
    expect([...el.querySelectorAll('.chess-clock')].map((c) => c.textContent)).toEqual(['10:00', '10:00'])
    expect(el.querySelector('.chess-control')?.textContent).toBe('Rápida 10+5')
  })
  it('sin opción (partida antigua) usa 5+3', () => {
    const el = montar({})
    expect(el.querySelector('.chess-clock')?.textContent).toBe('5:00')
    expect(el.querySelector('.chess-control')?.textContent).toBe('5+3 · el de siempre')
  })
})
