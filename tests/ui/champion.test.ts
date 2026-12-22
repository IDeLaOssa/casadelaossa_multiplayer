import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  emit: null as null | ((uid: string | null) => void),
  source: vi.fn(),
  un: vi.fn(),
}))
vi.mock('../../src/core/tournaments', () => ({
  watchLatestChampion: (cb: (uid: string | null) => void) => {
    h.source()
    h.emit = cb
    return h.un
  },
}))

import { currentChampion, resetChampion, startChampion, watchChampion, withTrophy } from '../../src/ui/champion'

describe('withTrophy', () => {
  it('pone el 🏆 tras el nombre del campeón', () => {
    expect(withTrophy('Ana', 'ana', 'ana')).toBe('Ana 🏆')
  })
  it('deja igual a los demás, o si aún no hay campeón', () => {
    expect(withTrophy('Beto', 'beto', 'ana')).toBe('Beto')
    expect(withTrophy('Ana', 'ana', null)).toBe('Ana')
  })
})

describe('campeón vigente', () => {
  beforeEach(() => {
    resetChampion()
    h.emit = null
    h.source.mockReset()
    h.un.mockReset()
  })

  it('una sola escucha para toda la web, repartida a las pantallas', () => {
    const a = vi.fn()
    const b = vi.fn()
    watchChampion(a)
    startChampion()
    startChampion()
    h.emit!('ana')
    watchChampion(b)
    expect(h.source).toHaveBeenCalledTimes(1)
    expect(a.mock.calls).toEqual([[null], ['ana']])
    expect(b.mock.calls).toEqual([['ana']])
    expect(currentChampion()).toBe('ana')
  })

  it('al terminar un torneo nuevo el 🏆 pasa al nuevo campeón', () => {
    let champion: string | null = null
    const names = (): string[] => ['ana', 'beto'].map((u) => withTrophy(u, u, champion))
    startChampion()
    watchChampion((c) => (champion = c))
    h.emit!('ana')
    expect(names()).toEqual(['ana 🏆', 'beto'])
    h.emit!('beto')
    expect(names()).toEqual(['ana', 'beto 🏆'])
  })

  it('quien deja de escuchar ya no recibe avisos', () => {
    const a = vi.fn()
    startChampion()
    watchChampion(a)()
    h.emit!('ana')
    expect(a.mock.calls).toEqual([[null]])
  })

  it('al cerrar sesión corta la escucha y olvida el campeón', () => {
    startChampion()
    h.emit!('ana')
    resetChampion()
    expect(h.un).toHaveBeenCalled()
    expect(currentChampion()).toBeNull()
    startChampion()
    expect(h.source).toHaveBeenCalledTimes(2)
  })
})
