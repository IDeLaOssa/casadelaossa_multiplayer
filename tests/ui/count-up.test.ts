import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { countUp } from '../../src/ui/components/count-up'

describe('countUp', () => {
  let el: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    el = document.createElement('span')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('va de 1200 a 1218: a medias está entre los dos y al final es 1218', () => {
    countUp(el, 1200, 1218, 1000)
    vi.advanceTimersByTime(500)
    const mid = Number(el.textContent)
    expect(mid).toBeGreaterThan(1200)
    expect(mid).toBeLessThan(1218)
    vi.advanceTimersByTime(600)
    expect(el.textContent).toBe('1218')
  })

  it('con movimiento reducido escribe el valor final al instante', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    countUp(el, 1200, 1218, 1000)
    expect(el.textContent).toBe('1218')
  })

  it('cancelar lo detiene donde estaba y no deja frames pendientes', () => {
    const cancel = countUp(el, 1200, 1218, 1000)
    vi.advanceTimersByTime(300)
    cancel()
    const frozen = el.textContent
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2000)
    expect(el.textContent).toBe(frozen)
  })

  it('cuenta hacia abajo', () => {
    countUp(el, 1200, 1186, 400)
    vi.advanceTimersByTime(1000)
    expect(el.textContent).toBe('1186')
  })
})
