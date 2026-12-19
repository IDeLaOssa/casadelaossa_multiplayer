import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Avatar } from '../../../src/core/types'
import { newCar, type Car } from '../../../src/games/racing/car'
import { MAX_SPEED } from '../../../src/games/racing/config'
import type { RcView } from '../../../src/games/racing/controller'
import { newProgress } from '../../../src/games/racing/race'
import { CAR_COLORS, SKID_COLOR, cameraFor, createRaceRenderer } from '../../../src/games/racing/render'
import { TRACKS } from '../../../src/games/racing/tracks'

const track = TRACKS.indianapolis

function view(over: Partial<RcView> = {}, me: Partial<Car> = {}, rival: Partial<Car> = {}): RcView {
  const a = { ...newCar(track, 0), ...me }
  const b = { ...newCar(track, 1), ...rival }
  return {
    track,
    laps: 3,
    me: { car: a, progress: newProgress(track, a), name: 'Ana', side: 'host' },
    rivals: [{ car: b, progress: newProgress(track, b), name: 'Beto', side: 'guest' }],
    phase: 'racing',
    countdownMs: 0,
    raceMs: 0,
    order: ['host', 'guest'],
    gapMs: 0,
    transport: 'p2p',
    rttMs: 40,
    result: null,
    finishTimes: { host: null, guest: null },
    rivalSilent: false,
    ...over,
  }
}

describe('cameraFor', () => {
  const W = 800
  const H = 500

  it('parado: centrada en el coche y con el zoom máximo', () => {
    const v = view({}, { x: 100, y: 200, vx: 0, vy: 0 })
    const c = cameraFor(v, W, H)
    expect(c.x).toBeCloseTo(100)
    expect(c.y).toBeCloseTo(200)
    for (const s of [100, 300, MAX_SPEED]) {
      expect(cameraFor(view({}, { x: 100, y: 200, vx: s, vy: 0 }), W, H).zoom).toBeLessThan(c.zoom)
    }
  })

  it('a máxima velocidad hacia la derecha: adelantada a la derecha y con menos zoom', () => {
    const rest = cameraFor(view({}, { x: 100, y: 200, vx: 0, vy: 0 }), W, H)
    const fast = cameraFor(view({}, { x: 100, y: 200, vx: MAX_SPEED, vy: 0 }), W, H)
    expect(fast.x).toBeGreaterThan(100 + 50)
    expect(fast.y).toBeCloseTo(200)
    expect(fast.zoom).toBeLessThan(rest.zoom)
    // El coche sigue dentro de la vista.
    expect(fast.x - 100).toBeLessThan(W / 2 / fast.zoom)
  })

  it('hacia arriba, adelantada hacia arriba', () => {
    const c = cameraFor(view({}, { x: 0, y: 0, vx: 0, vy: -MAX_SPEED }), W, H)
    expect(c.y).toBeLessThan(-50)
    expect(c.x).toBeCloseTo(0)
  })

  it('el zoom crece con la vista (el coche no se ve más pequeño en una pantalla grande)', () => {
    const v = view({}, { vx: 0, vy: 0 })
    expect(cameraFor(v, 1600, 1000).zoom).toBeGreaterThan(cameraFor(v, 400, 250).zoom)
  })

  it.each(['finished', 'over'] as const)('con phase %s encuadra el circuito entero', (phase) => {
    const v = view({ phase }, { x: 900, y: 600, vx: 300, vy: 0 })
    const c = cameraFor(v, W, H)
    const b = track.bounds
    expect(c.x).toBeCloseTo((b.x0 + b.x1) / 2)
    expect(c.y).toBeCloseTo((b.y0 + b.y1) / 2)
    expect(W / c.zoom).toBeGreaterThanOrEqual(b.x1 - b.x0)
    expect(H / c.zoom).toBeGreaterThanOrEqual(b.y1 - b.y0)
  })
})

// ---- Phaser simulado ----
type Call = [string, ...unknown[]]
function fakeGraphics(log: Call[]) {
  const chain: unknown = new Proxy(
    {},
    {
      get(_t, k: string) {
        return (...a: unknown[]) => {
          log.push([k, ...a])
          return chain
        }
      },
    },
  )
  return chain
}
type FakeImage = { key: string; x: number; y: number; visible: boolean }
function fakePhaser() {
  const textures: string[] = []
  const canvases: Record<string, HTMLCanvasElement> = {}
  const images: FakeImage[] = []
  const log: Call[] = []
  const cam = { zoom: 1, cx: 0, cy: 0, width: 800, height: 500 }
  let config: { scene: { create(this: unknown): void } } | null = null
  const destroy = vi.fn()
  const scene = {
    add: {
      graphics: () => fakeGraphics(log),
      image: (x: number, y: number, key: string) => {
        const im: FakeImage = { key, x, y, visible: true }
        const api = {
          setOrigin: () => api,
          setDisplaySize: () => api,
          setScale: () => api,
          setDepth: () => api,
          setPosition(x2: number, y2: number) {
            im.x = x2
            im.y = y2
            return api
          },
          setVisible(v: boolean) {
            im.visible = v
            return api
          },
        }
        images.push(im)
        return api
      },
    },
    textures: {
      addCanvas: (key: string, canvas: HTMLCanvasElement) => {
        textures.push(key)
        canvases[key] = canvas
      },
    },
    cameras: {
      main: {
        get width() { return cam.width },
        get height() { return cam.height },
        setZoom(z: number) { cam.zoom = z; return this },
        centerOn(x: number, y: number) { cam.cx = x; cam.cy = y; return this },
        setBackgroundColor() { return this },
        setRoundPixels() { return this },
      },
    },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { NONE: 0 },
    Game: vi.fn(function (this: unknown, c: typeof config) {
      config = c
      return { destroy, scale: { resize: vi.fn() } }
    }),
  }
  return { Phaser, textures, canvases, images, log, cam, destroy, create: () => config!.scene.create.call(scene) }
}

const AV: Avatar = { skin: 2, hair: 1, hairColor: '#3a2a1a', shirt: '#2f6fdb', shorts: '#f4f1e8', number: 4, shoes: 1 }

describe('createRaceRenderer con Phaser simulado', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('al crear la escena: textura del circuito y una de avatar por coche; avisa de que está listo', () => {
    const f = fakePhaser()
    const onReady = vi.fn()
    createRaceRenderer(f.Phaser as never, document.createElement('div'), track, onReady, { mine: AV, rival: null })
    f.create()
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(f.textures).toContain('rc-track')
    expect(f.textures).toContain('rc-avatar-mine')
    expect(f.textures).toContain('rc-avatar-rival')
    const keys = f.images.map((i) => i.key)
    expect(keys).toContain('rc-avatar-mine')
    expect(keys).toContain('rc-avatar-rival')
  })

  it('los coches son de colores distintos: yo amarillo, el rival rojo', () => {
    expect(CAR_COLORS.mine).not.toBe(CAR_COLORS.rival)
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    f.log.length = 0
    r.draw(view())
    const fills = f.log.filter((c) => c[0] === 'fillStyle').map((c) => c[1])
    expect(fills).toContain(CAR_COLORS.mine)
    expect(fills).toContain(CAR_COLORS.rival)
  })

  it('el avatar de cada coche va sobre su coche', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    r.draw(view({}, { x: 100, y: 200 }, { x: 500, y: 300 }))
    const mine = f.images.find((i) => i.key === 'rc-avatar-mine')!
    const rival = f.images.find((i) => i.key === 'rc-avatar-rival')!
    expect(Math.abs(mine.x - 100)).toBeLessThan(30)
    expect(Math.abs(mine.y - 200)).toBeLessThan(40)
    expect(Math.abs(rival.x - 500)).toBeLessThan(30)
    expect(Math.abs(rival.y - 300)).toBeLessThan(40)
  })

  const skidLines = (log: Call[]) => log.filter((c) => c[0] === 'lineStyle' && c[2] === SKID_COLOR).length

  it('marcas de derrape solo con skid > 0,5', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    for (let i = 0; i < 5; i++) r.draw(view({}, { x: 100 + i * 10, y: 200, vx: 400, skid: 0.3 }, { skid: 0 }))
    expect(skidLines(f.log)).toBe(0)
    f.log.length = 0
    for (let i = 5; i < 10; i++) r.draw(view({}, { x: 100 + i * 10, y: 200, vx: 400, skid: 0.9 }, { skid: 0 }))
    expect(skidLines(f.log)).toBeGreaterThan(0)
  })

  it('draw() mueve la cámara a cameraFor', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const v = view({}, { x: 321, y: 123, vx: 0, vy: 0 })
    r.draw(v)
    expect(f.cam.cx).toBeCloseTo(321)
    expect(f.cam.cy).toBeCloseTo(123)
    expect(f.cam.zoom).toBeGreaterThan(0)
  })

  it('destroy() libera el lienzo grande del circuito (ancho y alto a 0) tras destruir el juego', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const art = f.canvases['rc-track']!
    // Mientras dura la partida Phaser lo necesita (lienzo 2D, o volver a subirlo si se pierde el contexto WebGL).
    expect(art.width).toBeGreaterThan(0)
    r.draw(view())
    expect(art.width).toBeGreaterThan(0)
    r.destroy()
    expect(f.destroy).toHaveBeenCalledWith(true)
    expect(art.width).toBe(0)
    expect(art.height).toBe(0)
  })

  it('destroy() antes de crear la escena no falla', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    expect(() => r.destroy()).not.toThrow()
  })

  it('destroy() destruye el juego', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    r.destroy()
    expect(f.destroy).toHaveBeenCalledWith(true)
  })
})
