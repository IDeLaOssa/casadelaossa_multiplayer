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
  const banner = { text: '', visible: false, alpha: 1 }
  const setScroll = vi.fn()
  let config: { scene: { create(this: unknown): void } } | null = null
  const scene = {
    add: {
      graphics,
      text: (_x: number, _y: number, text: string) => {
        banner.text = text
        banner.visible = true
        const api = {
          setOrigin: () => api,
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
    Game: vi.fn(function (c: typeof config) { config = c; return { destroy: vi.fn() } }),
  }
  return { Phaser, log, banner, setScroll, create: () => config!.scene.create.call(scene) }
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
