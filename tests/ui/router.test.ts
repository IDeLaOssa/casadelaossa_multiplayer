import { afterEach, describe, expect, it, vi } from 'vitest'
import { navigate, onRoute, parseRoute } from '../../src/ui/router'

describe('parseRoute', () => {
  it('lee una ruta con parámetro', () => {
    expect(parseRoute('#/match/abc')).toEqual({ name: 'match', params: { id: 'abc' } })
  })

  it('ruta desconocida → lobby', () => {
    expect(parseRoute('#/nada/que/ver')).toEqual({ name: 'lobby', params: {} })
    expect(parseRoute('')).toEqual({ name: 'lobby', params: {} })
    expect(parseRoute('#/')).toEqual({ name: 'lobby', params: {} })
  })

  it('rutas sin parámetros', () => {
    for (const name of ['login', 'avatar', 'lobby', 'admin'] as const) {
      expect(parseRoute(`#/${name}`)).toEqual({ name, params: {} })
    }
  })

  it('result, profile y rankings con parámetro', () => {
    expect(parseRoute('#/result/m1')).toEqual({ name: 'result', params: { id: 'm1' } })
    expect(parseRoute('#/profile/u9')).toEqual({ name: 'profile', params: { uid: 'u9' } })
    expect(parseRoute('#/rankings/chess')).toEqual({ name: 'rankings', params: { game: 'chess' } })
  })

  it('rankings con parámetro opcional ausente', () => {
    expect(parseRoute('#/rankings')).toEqual({ name: 'rankings', params: {} })
  })

  it('falta un parámetro obligatorio o sobran segmentos → lobby', () => {
    expect(parseRoute('#/match')).toEqual({ name: 'lobby', params: {} })
    expect(parseRoute('#/match/a/b')).toEqual({ name: 'lobby', params: {} })
    expect(parseRoute('#/lobby/x')).toEqual({ name: 'lobby', params: {} })
  })

  it('decodifica el parámetro y tolera barra final', () => {
    expect(parseRoute('#/profile/a%20b/')).toEqual({ name: 'profile', params: { uid: 'a b' } })
  })
})

describe('navigate / onRoute', () => {
  afterEach(() => {
    window.location.hash = ''
  })

  it('cambia el hash y avisa a los oyentes', async () => {
    const cb = vi.fn()
    const off = onRoute(cb)
    navigate('#/match/xyz')
    expect(window.location.hash).toBe('#/match/xyz')
    await vi.waitFor(() => expect(cb).toHaveBeenCalledWith({ name: 'match', params: { id: 'xyz' } }))
    off()
  })

  it('acepta la ruta sin "#"', () => {
    navigate('/rankings')
    expect(window.location.hash).toBe('#/rankings')
  })

  it('navegar a la ruta actual vuelve a avisar', () => {
    navigate('#/admin')
    const cb = vi.fn()
    const off = onRoute(cb)
    navigate('#/admin')
    expect(cb).toHaveBeenCalledWith({ name: 'admin', params: {} })
    off()
  })

  it('tras darse de baja no avisa', async () => {
    const cb = vi.fn()
    const off = onRoute(cb)
    off()
    navigate('#/lobby')
    await new Promise((r) => setTimeout(r, 20))
    expect(cb).not.toHaveBeenCalled()
  })
})
