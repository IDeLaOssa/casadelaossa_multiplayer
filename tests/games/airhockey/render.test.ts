import { afterEach, describe, expect, it, vi } from 'vitest'
import { FASTER_MS } from '../../../src/games/airhockey/config'
import type { View } from '../../../src/games/airhockey/controller'
import { initialWorld, type World } from '../../../src/games/airhockey/physics'
import { createTableRenderer, TABLE_COLORS } from '../../../src/games/airhockey/render'
import { PARTICLE_R } from '../../../src/games/court/juice'

describe('colores de la mesa', () => {
  it('la línea y el círculo central son azules, distintos del rojo del mazo rival', () => {
    expect(TABLE_COLORS.center).toBe(0x3b82f6)
    expect(TABLE_COLORS.center).not.toBe(TABLE_COLORS.rival)
    expect(TABLE_COLORS.center).not.toBe(TABLE_COLORS.rivalDark)
  })
})

// ---- Phaser simulado ----
type Call = [string, ...unknown[]]
function fakePhaser() {
  const log: Call[] = []
  const graphics = () => {
    const chain: unknown = new Proxy(
      {},
      {
        get: (_t, k: string) => (...a: unknown[]) => {
          log.push([k, ...a])
          return chain
        },
      },
    )
    return chain
  }
  const banner = { text: '', visible: false, alpha: 1, x: 0, y: 0, originX: 0, originY: 0, fontSize: 0 }
  const setScroll = vi.fn()
  const setGameSize = vi.fn()
  let config: { scene: { create(this: unknown): void } } | null = null
  const scene = {
    add: {
      graphics,
      text: (x: number, y: number, text: string, style: { fontSize: string }) => {
        Object.assign(banner, { text, x, y, visible: true, fontSize: parseFloat(style.fontSize) })
        const api = {
          width: 150,
          height: 34,
          setOrigin(ox: number, oy = ox) { Object.assign(banner, { originX: ox, originY: oy }); return api },
          setPosition(x2: number, y2: number) { Object.assign(banner, { x: x2, y: y2 }); return api },
          setVisible(v: boolean) { banner.visible = v; return api },
          setAlpha(a: number) { banner.alpha = a; return api },
        }
        return api
      },
    },
    cameras: { main: { setScroll } },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Game: vi.fn(function (c: typeof config) { config = c; return { destroy: vi.fn(), scale: { getParentBounds: vi.fn(), setGameSize } } }),
  }
  return { Phaser, log, banner, setScroll, setGameSize, config: () => config as unknown as { width: number; height: number }, create: () => config!.scene.create.call(scene) }
}

describe('sensación en la mesa', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const view = (over: Partial<World> = {}, puck: Partial<World['puck']> = {}): View => {
    const world = { ...initialWorld(), pauseMs: 0, ...over }
    world.puck = { ...world.puck, ...puck }
    return { world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: null }
  }
  const setup = (reduced = false) => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, vibrate })
    const f = fakePhaser()
    const r = createTableRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const now = vi.spyOn(performance, 'now')
    const draw = (t: number, v: View) => {
      now.mockReturnValue(t)
      f.log.length = 0
      r.draw(v)
    }
    const shake = () => Math.hypot(...(f.setScroll.mock.lastCall as [number, number]))
    const sparks = () => f.log.filter((c) => c[0] === 'fillCircle' && c[3] === PARTICLE_R).length
    return { f, draw, shake, sparks, vibrate }
  }

  it('gol: sacude 10 px, se apaga a los 90 ms y vibra 40 ms', () => {
    const { draw, shake, vibrate } = setup()
    draw(0, view())
    draw(16, view({ score: { host: 1, guest: 0 } }))
    expect(shake()).toBeCloseTo(10)
    expect(vibrate).toHaveBeenCalledWith(40)
    draw(16 + 90, view({ score: { host: 1, guest: 0 } }))
    expect(shake()).toBe(0)
  })

  it('sin sacudida no toca la cámara ni consulta el DOM en cada fotograma', () => {
    const { f, draw } = setup()
    draw(0, view())
    const query = vi.spyOn(HTMLElement.prototype, 'querySelector')
    f.setScroll.mockClear()
    draw(16, view())
    draw(32, view())
    expect(query).not.toHaveBeenCalled()
    expect(f.setScroll).not.toHaveBeenCalled()
  })

  it('golpe fuerte: partículas y vibración de 12 ms', () => {
    const { draw, sparks, vibrate } = setup()
    draw(0, view())
    expect(sparks()).toBe(0)
    draw(16, view({ rally: 1 }, { vy: -900 }))
    draw(100, view({ rally: 1 }, { vy: -900 }))
    expect(sparks()).toBeGreaterThan(0)
    expect(vibrate).toHaveBeenCalledWith(12)
  })

  it('con movimiento reducido no hay sacudida, partículas ni vibración', () => {
    const { draw, shake, sparks, vibrate } = setup(true)
    draw(0, view())
    draw(16, view({ rally: 1 }, { vy: -900 }))
    draw(32, view({ rally: 1, score: { host: 1, guest: 0 } }))
    expect(shake()).toBe(0)
    expect(sparks()).toBe(0)
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('«¡Más rápido!» sale al subir de nivel, debajo del disco, y se va', () => {
    const { f, draw } = setup()
    draw(0, view({ rally: 5 }))
    expect(f.banner).toMatchObject({ text: '¡Más rápido!', visible: false })
    draw(16, view({ rally: 6 }))
    expect(f.banner.visible).toBe(true)
    draw(16 + FASTER_MS, view({ rally: 6 }))
    expect(f.banner.visible).toBe(false)
  })

  it('en horizontal el lienzo es 900×500 y la mesa se pinta girada; al volver a vertical, derecha', () => {
    const f = fakePhaser()
    const r = createTableRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, true)
    expect([f.config().width, f.config().height]).toEqual([900, 500])
    f.create()
    const transform = () => f.log.filter((c) => c[0] === 'setAngle' || c[0] === 'setPosition').map((c) => c.slice(1))
    expect(transform()).toEqual([[900, 0], [90], [900, 0], [90]])
    f.log.length = 0
    r.setLandscape(false)
    expect(f.setGameSize).toHaveBeenLastCalledWith(500, 900)
    expect(transform()).toEqual([[0, 0], [0], [0, 0], [0]])
    r.setLandscape(true)
    expect(f.setGameSize).toHaveBeenLastCalledWith(900, 500)
  })

  it('«¡Más rápido!» va pequeño en el extremo de la línea central: derecha en vertical, abajo en horizontal', () => {
    const { f } = setup()
    expect(f.banner.fontSize).toBeLessThanOrEqual(26)
    expect(f.banner).toMatchObject({ y: 450, originX: 1, originY: 0.5 })
    expect(f.banner.x).toBeGreaterThan(460)
    const g = fakePhaser()
    createTableRenderer(g.Phaser as never, document.createElement('div'), 'host', undefined, true)
    g.create()
    expect(g.banner).toMatchObject({ x: 450, originX: 0.5, originY: 1 })
    expect(g.banner.y).toBeGreaterThan(460)
  })

  it('«¡Más rápido!» se transparenta si el disco o un mazo pasan por ahí', () => {
    const { f, draw } = setup()
    draw(0, view({ rally: 5 }))
    draw(16, view({ rally: 6 }, { x: 100, y: 200 }))
    expect(f.banner.alpha).toBe(1)
    draw(32, view({ rally: 6 }, { x: 420, y: 450 }))
    expect(f.banner.alpha).toBeLessThan(0.5)
    const over = view({ rally: 6 }, { x: 100, y: 200 })
    over.world.mallets = { ...over.world.mallets, host: { x: 440, y: 490, vx: 0, vy: 0 } }
    draw(48, over)
    expect(f.banner.alpha).toBeLessThan(0.5)
  })

  it('rebote en banda: destello que se apaga', () => {
    const { f, draw } = setup()
    const flash = () => f.log.filter((c) => c[0] === 'fillStyle' && c[1] === TABLE_COLORS.flash).length
    draw(0, view({}, { x: 25, vx: -500 }))
    expect(flash()).toBe(0)
    draw(16, view({}, { x: 24, vx: 450 }))
    expect(flash()).toBe(1)
    draw(500, view({}, { x: 60, vx: 450 }))
    expect(flash()).toBe(0)
  })
})
