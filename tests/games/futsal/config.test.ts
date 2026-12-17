import { afterEach, describe, expect, it, vi } from 'vitest'
import { MATCH_MS, matchMs } from '../../../src/games/futsal/config'

afterEach(() => {
  vi.unstubAllEnvs()
  localStorage.clear()
})

describe('duración del partido', () => {
  it('MATCH_MS es 180000 y es lo que vale sin nada más', () => {
    expect(MATCH_MS).toBe(180_000)
    expect(matchMs()).toBe(180_000)
  })

  it('en modo emuladores lee localStorage["fs-match-ms"]', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    localStorage.setItem('fs-match-ms', '5000')
    expect(matchMs()).toBe(5000)
  })

  it('fuera de modo emuladores ignora localStorage["fs-match-ms"]', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    localStorage.setItem('fs-match-ms', '5000')
    expect(matchMs()).toBe(180_000)
  })

  it('un valor no válido deja MATCH_MS', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    for (const v of ['0', '-2', 'abc', '1.5', '']) {
      localStorage.setItem('fs-match-ms', v)
      expect(matchMs()).toBe(180_000)
    }
  })
})
