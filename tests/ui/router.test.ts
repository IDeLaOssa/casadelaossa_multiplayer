import { afterEach, describe, expect, it, vi } from 'vitest'
import { navigate, onRoute, parseRoute, routeHash } from '../../src/ui/router'

describe('parseRoute', () => {
  it('lee una ruta con parámetro', () => {
    expect(parseRoute('#/match/abc')).toEqual({ name: 'match', params: { id: 'abc' } })
  })

  it('ruta desconocida → menú', () => {
    expect(parseRoute('#/nada/que/ver')).toEqual({ name: 'menu', params: {} })
    expect(parseRoute('')).toEqual({ name: 'menu', params: {} })
    expect(parseRoute('#/')).toEqual({ name: 'menu', params: {} })
  })

  it('rutas sin parámetros', () => {
    for (const name of ['login', 'avatar', 'menu', 'amigos', 'admin'] as const) {
      expect(parseRoute(`#/${name}`)).toEqual({ name, params: {} })
    }
  })

  it('result, profile y rankings con parámetro', () => {
    expect(parseRoute('#/result/m1')).toEqual({ name: 'result', params: { id: 'm1' } })
    expect(parseRoute('#/profile/u9')).toEqual({ name: 'profile', params: { uid: 'u9' } })
    expect(parseRoute('#/rankings/chess')).toEqual({ name: 'rankings', params: { game: 'chess' } })
  })

  it('torneo con id (sin id → menú)', () => {
    expect(parseRoute('#/torneo/t1')).toEqual({ name: 'torneo', params: { id: 't1' } })
    expect(parseRoute('#/torneo')).toEqual({ name: 'menu', params: {} })
    expect(routeHash('torneo', { id: 't1' })).toBe('#/torneo/t1')
  })

  it('rankings con parámetro opcional ausente', () => {
    expect(parseRoute('#/rankings')).toEqual({ name: 'rankings', params: {} })
  })

  it('falta un parámetro obligatorio o sobran segmentos → menú', () => {
    expect(parseRoute('#/match')).toEqual({ name: 'menu', params: {} })
    expect(parseRoute('#/match/a/b')).toEqual({ name: 'menu', params: {} })
    expect(parseRoute('#/lobby/x')).toEqual({ name: 'menu', params: {} })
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
    navigate('#/menu')
    await new Promise((r) => setTimeout(r, 20))
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('rutas del menú', () => {
  it('#/lobby redirige al menú', () => expect(parseRoute('#/lobby')).toEqual({ name: 'menu', params: {} }))
  it('ruta desconocida o vacía → menú', () => {
    expect(parseRoute('')).toEqual({ name: 'menu', params: {} })
    expect(parseRoute('#/xyz').name).toBe('menu')
  })
  it('juegos con y sin juego', () => {
    expect(parseRoute('#/juegos')).toEqual({ name: 'juegos', params: {} })
    expect(parseRoute('#/juegos/chess')).toEqual({ name: 'juegos', params: { game: 'chess' } })
  })
  it('amigos', () => expect(parseRoute('#/amigos')).toEqual({ name: 'amigos', params: {} }))
  it('routeHash de las nuevas', () => {
    expect(routeHash('menu')).toBe('#/menu')
    expect(routeHash('juegos', { game: 'chess' })).toBe('#/juegos/chess')
  })
})

describe('ruta de entrenamiento', () => {
  it('lleva el juego y, en carreras, el circuito', () => {
    expect(parseRoute('#/entrenar/futsal')).toEqual({ name: 'entrenar', params: { game: 'futsal' } })
    expect(parseRoute('#/entrenar/racing/monaco')).toEqual({ name: 'entrenar', params: { game: 'racing', circuit: 'monaco' } })
    expect(routeHash('entrenar', { game: 'racing', circuit: 'monaco' })).toBe('#/entrenar/racing/monaco')
    expect(routeHash('entrenar', { game: 'futsal' })).toBe('#/entrenar/futsal')
  })

  it('sin juego o con trozos de más, al menú', () => {
    expect(parseRoute('#/entrenar').name).toBe('menu')
    expect(parseRoute('#/entrenar/racing/monaco/x').name).toBe('menu')
  })
})
