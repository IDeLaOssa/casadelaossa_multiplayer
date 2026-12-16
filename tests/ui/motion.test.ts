import { afterEach, describe, expect, it, vi } from 'vitest'
import { prefersReducedMotion } from '../../src/ui/motion'

describe('prefersReducedMotion', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('sin matchMedia → false', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(prefersReducedMotion()).toBe(false)
  })
  it('con reduce → true', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(prefersReducedMotion()).toBe(true)
  })
})
