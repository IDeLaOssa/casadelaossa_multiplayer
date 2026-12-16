import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { launchConfetti } from '../../src/ui/components/confetti'

describe('launchConfetti', () => {
  let host: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    // jsdom no implementa el contexto 2D; basta con que exista.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    host = document.createElement('div')
    document.body.replaceChildren(host)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('crea un canvas .confetti y lo quita a los 2000 ms', () => {
    launchConfetti(host, ['#f00', '#0f0'])
    expect(host.querySelector('canvas.confetti')).not.toBeNull()
    vi.advanceTimersByTime(1900)
    expect(host.querySelector('canvas.confetti')).not.toBeNull()
    vi.advanceTimersByTime(300)
    expect(host.querySelector('canvas.confetti')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancelar lo quita al momento y no deja frames pendientes', () => {
    const cancel = launchConfetti(host, ['#f00'])
    vi.advanceTimersByTime(300)
    cancel()
    expect(host.querySelector('.confetti')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('con movimiento reducido no crea nada', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const cancel = launchConfetti(host, ['#f00'])
    expect(host.querySelector('.confetti')).toBeNull()
    expect(() => cancel()).not.toThrow()
  })
})
