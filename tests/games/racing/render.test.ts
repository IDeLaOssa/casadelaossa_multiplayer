import * as motion from '../../../src/ui/motion'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Avatar } from '../../../src/core/types'
import { newCar, type Car } from '../../../src/games/racing/car'
import { MAX_SPEED } from '../../../src/games/racing/config'
import type { RcView } from '../../../src/games/racing/controller'
import { newProgress } from '../../../src/games/racing/race'
import { CAR_COLORS, CHARGE_COLORS, FLAME_COLOR, WIND_COLOR, SKID_STYLE, PARTICLE_COLORS, PARTICLE_MAX, SKID_COLOR, cameraFor, avoidBoxes, createRaceRenderer, offscreenArrow } from '../../../src/games/racing/render'
import { surfaceAt, pointAt, type Surface, type Track } from '../../../src/games/racing/track'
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

  it('en pantalla táctil enseña más pista por delante, con el coche aún dentro', () => {
    const v = view({}, { x: 0, y: 0, vx: MAX_SPEED, vy: 0 })
    const ahead = (c: { x: number; zoom: number }) => c.x + 374 / 2 / c.zoom
    const touch = cameraFor(v, 374, 430, true)
    expect(ahead(touch)).toBeGreaterThan(ahead(cameraFor(v, 374, 430)) * 1.25)
    expect(touch.x).toBeLessThan((374 / 2 / touch.zoom) * 0.8)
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
type FakeImage = { key: string; x: number; y: number; visible: boolean; rot?: number; alpha?: number }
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
          setAlpha(a: number) {
            im.alpha = a
            return api
          },
          setDisplaySize: () => api,
          setScale: () => api,
          setRotation(r: number) {
            im.rot = r
            return api
          },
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
      exists: (key: string) => textures.includes(key),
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

  it('los coches son de colores distintos: yo amarillo, el rival rojo, con una textura por equipo y estilo', () => {
    expect(CAR_COLORS.mine).not.toBe(CAR_COLORS.rival)
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    expect(f.textures).toContain('rc-car-mine-f1')
    expect(f.textures).toContain('rc-car-rival-f1')
    r.draw(view({}, { x: 100, y: 200, angle: 1 }, { x: 500, y: 300, angle: 2 }))
    const mine = f.images.find((i) => i.key === 'rc-car-mine-f1')!
    const rival = f.images.find((i) => i.key === 'rc-car-rival-f1')!
    expect([mine.x, mine.y, mine.rot]).toEqual([100, 200, 1])
    expect([rival.x, rival.y, rival.rot]).toEqual([500, 300, 2])
  })

  it.each([
    ['amorebieta', 'rally'],
    ['rovaniemi', 'rally-snow'],
  ] as const)('el estilo del coche sale del circuito: %s → %s', (id, style) => {
    const f = fakePhaser()
    createRaceRenderer(f.Phaser as never, document.createElement('div'), TRACKS[id])
    f.create()
    expect(f.textures).toContain(`rc-car-mine-${style}`)
    expect(f.textures).toContain(`rc-car-rival-${style}`)
  })

  it('1000 fotogramas no crean texturas ni sprites nuevos; el avatar sigue encima del coche', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const tex = f.textures.length
    const imgs = f.images.length
    for (let i = 0; i < 1000; i++) r.draw(view({}, { x: i, y: 200 }, { x: 500, y: 300 }))
    expect(f.textures.length).toBe(tex)
    expect(f.images.length).toBe(imgs)
    const order = f.images.map((i) => i.key)
    expect(order.indexOf('rc-car-mine-f1')).toBeLessThan(order.indexOf('rc-avatar-mine'))
    const mine = f.images.find((i) => i.key === 'rc-avatar-mine')!
    expect(mine.x).toBe(999)
  })

  it('sin rival, su sprite se oculta; con rival, se muestra', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const rival = f.images.find((i) => i.key === 'rc-car-rival-f1')!
    r.draw(view())
    expect(rival.visible).toBe(true)
    r.draw(view({ rivals: [] }))
    expect(rival.visible).toBe(false)
    r.draw(view())
    expect(rival.visible).toBe(true)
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

  it('las marcas en nieve son más marcadas que en asfalto', () => {
    const widths = (t: Track): [number, number] => {
      const f = fakePhaser()
      const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), t)
      f.create()
      for (let i = 0; i < 6; i++) r.draw({ ...view(), track: t, me: { ...view().me, car: { ...newCar(t, 0), x: 100 + i * 10, y: 200, vx: 400, skid: 0.9 } } })
      const l = f.log.find((c) => c[0] === 'lineStyle' && c[2] === SKID_COLOR)!
      return [l[1] as number, l[3] as number]
    }
    const [aw, aa] = widths(TRACKS.indianapolis)
    const [sw, sa] = widths(TRACKS.rovaniemi)
    expect(sw).toBeGreaterThan(aw)
    expect(sa).toBeGreaterThan(aa)
    expect(SKID_STYLE.snow.alpha).toBeGreaterThan(SKID_STYLE.default.alpha)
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

describe('offscreenArrow', () => {
  const cam = { x: 0, y: 0, zoom: 1 }
  it('null con el objetivo dentro de la vista (también en el borde)', () => {
    expect(offscreenArrow(cam, 800, 500, { x: 100, y: -50 })).toBeNull()
    expect(offscreenArrow(cam, 800, 500, { x: 400, y: 250 })).toBeNull()
    // El zoom cuenta: a 0,5 la vista abarca 1600 × 1000.
    expect(offscreenArrow({ ...cam, zoom: 0.5 }, 800, 500, { x: 700, y: 400 })).toBeNull()
  })

  it('a la derecha: en el borde derecho, a media altura y apuntando a +x', () => {
    const a = offscreenArrow(cam, 800, 500, { x: 2000, y: 0 })!
    expect(a.x).toBeGreaterThan(740)
    expect(a.x).toBeLessThan(800)
    expect(a.y).toBeCloseTo(250)
    expect(a.angle).toBeCloseTo(0)
  })

  it('arriba, a la izquierda y en diagonal: borde y ángulo hacia el objetivo', () => {
    const up = offscreenArrow(cam, 800, 500, { x: 0, y: -3000 })!
    expect(up.y).toBeLessThan(60)
    expect(up.x).toBeCloseTo(400)
    expect(up.angle).toBeCloseTo(-Math.PI / 2)
    const left = offscreenArrow(cam, 800, 500, { x: -900, y: 0 })!
    expect(left.x).toBeLessThan(60)
    expect(Math.abs(left.angle)).toBeCloseTo(Math.PI)
    const diag = offscreenArrow(cam, 800, 500, { x: 1000, y: 1000 })!
    expect(diag.angle).toBeCloseTo(Math.PI / 4)
    expect(diag.x).toBeLessThanOrEqual(800)
    expect(diag.y).toBeLessThanOrEqual(500)
    expect(diag.y).toBeGreaterThan(400)
  })

  it('la cámara descentrada desplaza la vista', () => {
    expect(offscreenArrow({ x: 1000, y: 0, zoom: 1 }, 800, 500, { x: 1200, y: 0 })).toBeNull()
    expect(offscreenArrow({ x: 1000, y: 0, zoom: 1 }, 800, 500, { x: 0, y: 0 })!.x).toBeLessThan(60)
  })
})

describe('flecha al rival en el renderizador', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('se ve con el rival lejos (con la diferencia) y se oculta cuando está a la vista; destroy la quita', () => {
    const f = fakePhaser()
    const parent = document.createElement('div')
    const r = createRaceRenderer(f.Phaser as never, parent, track)
    f.create()
    const arrow = parent.querySelector<HTMLElement>('.rc-arrow')!
    expect(arrow.hidden).toBe(true)
    r.draw(view({ gapMs: 1400 }, { x: 0, y: 0 }, { x: 4000, y: 0 }))
    expect(arrow.hidden).toBe(false)
    expect(arrow.querySelector('.rc-arrow-gap')!.textContent).toBe('+1,4 s')
    r.draw(view({ gapMs: 1400 }, { x: 0, y: 0 }, { x: 60, y: 0 }))
    expect(arrow.hidden).toBe(true)
    r.draw(view({ gapMs: -800 }, { x: 0, y: 0 }, { x: -4000, y: 0 }))
    expect(arrow.hidden).toBe(false)
    expect(arrow.querySelector('.rc-arrow-gap')!.textContent).toBe('−0,8 s')
    r.destroy()
    expect(parent.querySelector('.rc-arrow')).toBeNull()
  })

  it('sin diferencia conocida, flecha sin texto; en la cuenta atrás no hay flecha', () => {
    const f = fakePhaser()
    const parent = document.createElement('div')
    const r = createRaceRenderer(f.Phaser as never, parent, track)
    f.create()
    const arrow = parent.querySelector<HTMLElement>('.rc-arrow')!
    r.draw(view({ gapMs: null }, { x: 0, y: 0 }, { x: 4000, y: 0 }))
    expect(arrow.hidden).toBe(false)
    expect(arrow.querySelector('.rc-arrow-gap')!.textContent).toBe('')
    r.draw(view({ phase: 'countdown' }, { x: 0, y: 0 }, { x: 4000, y: 0 }))
    expect(arrow.hidden).toBe(true)
  })
})

describe('la flecha no pisa el HUD ni el minimapa', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    ({ left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0, x: x0, y: y0 }) as DOMRect

  it('con el rival arriba a la izquierda o a la derecha, la caja de la flecha queda fuera de las dos cajas', () => {
    const f = fakePhaser()
    const box = document.createElement('div')
    const parent = document.createElement('div')
    const hud = document.createElement('div')
    hud.className = 'rc-hud'
    const mini = document.createElement('div')
    mini.className = 'rc-minimap'
    box.append(parent, hud, mini)
    vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 800, 500))
    vi.spyOn(hud, 'getBoundingClientRect').mockReturnValue(rect(8, 8, 180, 120))
    vi.spyOn(mini, 'getBoundingClientRect').mockReturnValue(rect(630, 8, 792, 110))
    const r = createRaceRenderer(f.Phaser as never, parent, track)
    f.create()
    const arrow = parent.querySelector<HTMLElement>('.rc-arrow')!
    for (const rx of [-4000, 4000, -900, 900, 0]) {
      r.draw(view({}, { x: 0, y: 0 }, { x: rx, y: -3000 }))
      expect(arrow.hidden).toBe(false)
      const x = parseFloat(arrow.style.left)
      const y = parseFloat(arrow.style.top)
      for (const [x0, y0, x1, y1] of [[8, 8, 180, 120], [630, 8, 792, 110]]) {
        const inside = x + 30 > x0! && x - 30 < x1! && y + 26 > y0! && y - 26 < y1!
        expect(inside, `rival en x=${rx}: flecha en ${x},${y}`).toBe(false)
      }
    }
  })

  it('avoidBoxes deja igual lo que no choca y no se sale de la vista', () => {
    expect(avoidBoxes({ x: 400, y: 30 }, [{ x0: 8, y0: 8, x1: 180, y1: 120 }], 800, 500)).toEqual({ x: 400, y: 30 })
    const p = avoidBoxes({ x: 40, y: 30 }, [{ x0: 8, y0: 8, x1: 180, y1: 120 }], 800, 500)
    expect(p.x).toBeGreaterThanOrEqual(30)
    expect(p.y).toBeGreaterThanOrEqual(26)
    expect(p.x >= 210 || p.y >= 146).toBe(true)
  })
})

describe('partículas de las ruedas traseras', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  /** Colores de los círculos (partículas) pintados desde la última limpieza del gráfico. */
  function dust(log: Call[]): number[] {
    const out: number[] = []
    log.forEach((c, i) => {
      if (c[0] === 'fillCircle') out.push(log[i - 1]![1] as number)
    })
    return out
  }
  /** Un punto de la pista con ese suelo (en el centro, o fuera para la hierba). */
  function spot(t: Track, surface: Surface): { x: number; y: number; angle: number } {
    for (let s = 0; s < t.length; s += 25) {
      const p = pointAt(t, s)
      if (surfaceAt(t, p) === surface) return p
    }
    if (surface === 'grass') return { x: t.bounds.x0 - 500, y: t.bounds.y0 - 500, angle: 0 }
    throw new Error(`sin ${surface}`)
  }
  /** Dibuja unos fotogramas derrapando sobre ese suelo; devuelve lo pintado en el último. */
  function skidOn(t: Track, surface: Surface): number[] {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), t)
    f.create()
    const p = spot(t, surface)
    const v = (i: number): RcView => {
      const a = { ...newCar(t, 0), x: p.x + i * 6, y: p.y, angle: 0, vx: 400, skid: 0.9 }
      const b = newCar(t, 1)
      return { ...view(), track: t, me: { car: a, progress: newProgress(t, a), name: 'Ana', side: 'host' }, rivals: [{ car: { ...b, skid: 0 }, progress: newProgress(t, b), name: 'Beto', side: 'guest' }] }
    }
    for (let i = 0; i < 6; i++) r.draw(v(i))
    f.log.length = 0
    r.draw(v(7))
    return dust(f.log)
  }

  it.each([
    ['asphalt', TRACKS.indianapolis],
    ['dirt', TRACKS.amorebieta],
    ['snow', TRACKS.rovaniemi],
    ['ice', TRACKS.rovaniemi],
  ] as const)('color según el suelo: %s', (surface, t) => {
    const colors = skidOn(t, surface)
    expect(colors.length).toBeGreaterThan(0)
    for (const c of colors) expect(c).toBe(PARTICLE_COLORS[surface])
  })

  it('polvo marrón en tierra, blanco en nieve y hielo, gris claro en asfalto', () => {
    expect(PARTICLE_COLORS.dirt).toBe(0x8b5a2b)
    expect(PARTICLE_COLORS.snow).toBe(0xffffff)
    expect(PARTICLE_COLORS.ice).toBe(0xffffff)
    expect(PARTICLE_COLORS.asphalt).toBe(0xd1d5db)
  })

  it('sin derrape (skid ≤ 0,5) no salen partículas', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    for (let i = 0; i < 10; i++) r.draw(view({}, { x: 100 + i * 10, y: 200, vx: 400, skid: 0.4 }, { skid: 0 }))
    expect(dust(f.log)).toHaveLength(0)
  })

  it('con movimiento reducido no hay partículas (las marcas sí)', () => {
    vi.spyOn(motion, 'prefersReducedMotion').mockReturnValue(true)
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    for (let i = 0; i < 10; i++) r.draw(view({}, { x: 100 + i * 10, y: 200, vx: 400, skid: 0.9 }, { skid: 0 }))
    expect(dust(f.log)).toHaveLength(0)
    expect(f.log.some((c) => c[0] === 'lineStyle' && c[2] === SKID_COLOR)).toBe(true)
  })

  it('1000 fotogramas derrapando: como mucho 60 vivas por coche y no se crean más objetos de Phaser', () => {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const created = f.images.length
    let t = 0
    vi.spyOn(performance, 'now').mockImplementation(() => t)
    let maxLive = 0
    for (let i = 0; i < 1000; i++) {
      t += 4 // muy rápido: todas siguen vivas (500 ms de vida)
      f.log.length = 0
      // Los dos coches derrapan, así se prueba el tope de cada uno.
      r.draw(view({}, { x: 100 + (i % 50) * 5, y: 200, vx: 400, skid: 0.9 }, { x: 800 + (i % 50) * 5, y: 600, vx: 400, skid: 0.9 }))
      maxLive = Math.max(maxLive, dust(f.log).length)
    }
    // El tope se alcanza (hay más emisión que 60 en 500 ms) y no se pasa.
    expect(maxLive).toBe(PARTICLE_MAX * 2)
    expect(f.images.length).toBe(created)
  })
})

describe('turbo, rebufo, choque y fantasma en el renderizador', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(motion, 'prefersReducedMotion').mockImplementation(() => reduced)
  })
  afterEach(() => vi.restoreAllMocks())
  let now = 1000
  let reduced = false

  function mount() {
    const f = fakePhaser()
    const r = createRaceRenderer(f.Phaser as never, document.createElement('div'), track)
    f.create()
    const draw = (v: RcView) => {
      f.log.length = 0
      now += 16
      r.draw(v)
    }
    return { f, draw }
  }
  const styled = (log: Call[], fn: string, color: number) => log.some((c) => c[0] === fn && c.includes(color))
  const still = { x: 100, y: 200, vx: 0, vy: 0 }

  it('el anillo de carga cambia de color: gris, amarillo, naranja; sin carga, no está', () => {
    reduced = false
    const { f, draw } = mount()
    draw(view({}, still))
    expect(f.log.some((c) => c[0] === 'arc')).toBe(false)
    for (const [charge, color] of [[0.2, CHARGE_COLORS.low], [0.5, CHARGE_COLORS.mid], [0.9, CHARGE_COLORS.high]] as const) {
      draw(view({}, { ...still, charge }))
      expect(f.log.some((c) => c[0] === 'arc')).toBe(true)
      expect(styled(f.log, 'lineStyle', color)).toBe(true)
    }
  })

  it('con turbo hay llama (también la del rival) y la cámara aleja un poco', () => {
    reduced = false
    const a = mount()
    a.draw(view({}, still))
    const zoom = a.f.cam.zoom
    expect(styled(a.f.log, 'fillStyle', FLAME_COLOR)).toBe(false)
    a.draw(view({}, still, { boost: 0.5 }))
    expect(styled(a.f.log, 'fillStyle', FLAME_COLOR)).toBe(true)
    for (let i = 0; i < 60; i++) a.draw(view({}, { ...still, boost: 1 }))
    expect(styled(a.f.log, 'fillStyle', FLAME_COLOR)).toBe(true)
    expect(a.f.cam.zoom).toBeLessThan(zoom * 0.97)
  })

  it('el rebufo dibuja líneas de viento', () => {
    reduced = false
    const { f, draw } = mount()
    draw(view({}, still))
    expect(styled(f.log, 'lineStyle', WIND_COLOR)).toBe(false)
    draw(view({}, { ...still, slip: 1 }))
    expect(styled(f.log, 'lineStyle', WIND_COLOR)).toBe(true)
  })

  it('con movimiento reducido: anillo y llama sí; viento, chispas, zoom, sacudida y vibración no', () => {
    reduced = true
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    const { f, draw } = mount()
    draw(view({ crashes: 0 }, still))
    const { zoom, cx } = f.cam
    for (let i = 0; i < 30; i++) draw(view({ crashes: 1 }, { ...still, charge: 0.9, boost: 1, slip: 1, skid: 1 }))
    expect(f.log.some((c) => c[0] === 'arc')).toBe(true)
    expect(styled(f.log, 'fillStyle', FLAME_COLOR)).toBe(true)
    expect(styled(f.log, 'lineStyle', WIND_COLOR)).toBe(false)
    expect(styled(f.log, 'fillStyle', CHARGE_COLORS.high)).toBe(false)
    expect(f.cam.zoom).toBeCloseTo(zoom)
    expect(f.cam.cx).toBeCloseTo(cx)
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('chispas al cargar; choque: sacudida corta y vibración de 25 ms, una vez', () => {
    reduced = false
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    const { f, draw } = mount()
    for (let i = 0; i < 3; i++) draw(view({}, { ...still, x: 100 + i * 8, charge: 0.9, skid: 1 }))
    expect(styled(f.log, 'fillStyle', CHARGE_COLORS.high)).toBe(true)
    draw(view({ crashes: 0 }, still))
    const cx = f.cam.cx
    draw(view({ crashes: 1 }, still))
    draw(view({ crashes: 1 }, still))
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(vibrate).toHaveBeenCalledWith(25)
    expect(Math.abs(f.cam.cx - cx) * f.cam.zoom).toBeGreaterThan(0.5)
    expect(Math.abs(f.cam.cx - cx) * f.cam.zoom).toBeLessThanOrEqual(5)
    now += 1000
    draw(view({ crashes: 1 }, still))
    expect(f.cam.cx).toBeCloseTo(cx)
  })

  it('el fantasma: sprite propio con contorno y alfa 0,4, solo cuando lo hay', () => {
    reduced = false
    const { f, draw } = mount()
    const ghost = f.images.find((i) => i.alpha === 0.4)!
    expect(ghost.key).toBe('rc-ghost-f1')
    draw(view({ ghost: null }, still))
    expect(ghost.visible).toBe(false)
    draw(view({ ghost: { x: 50, y: 60, angle: 1 } }, still))
    expect([ghost.visible, ghost.x, ghost.y, ghost.rot]).toEqual([true, 50, 60, 1])
  })
})

describe('la flecha esquiva los mandos táctiles', () => {
  let now = 1000
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(performance, 'now').mockImplementation(() => now)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  const rect = (x0: number, y0: number, w: number, h: number) =>
    ({ left: x0, top: y0, right: x0 + w, bottom: y0 + h, width: w, height: h }) as DOMRect

  it.each(['rc-wheel', 'rc-btn', 'rc-stick-base', 'rc-tilt', 'rc-mode-btn'])(
    '.%s: la flecha no cae encima; se mide al montar y al redimensionar, no en cada fotograma',
    (cls) => {
      const root = document.createElement('div')
      root.className = 'rc-root'
      const box = document.createElement('div')
      const stage = document.createElement('div')
      const pad = document.createElement('div')
      pad.className = 'rc-pad'
      const control = document.createElement('div')
      control.className = cls
      pad.append(control)
      box.append(stage)
      root.append(box, pad)
      document.body.append(root)
      // Abajo a la izquierda, donde cae la flecha de un rival a la izquierda y abajo (vista 800 × 500).
      let where = rect(0, 380, 140, 120)
      const spy = vi.fn(() => where)
      control.getBoundingClientRect = spy
      const f = fakePhaser()
      const r = createRaceRenderer(f.Phaser as never, stage, track)
      f.create()
      const arrow = stage.querySelector<HTMLElement>('.rc-arrow')!
      const at = () => ({ x: parseFloat(arrow.style.left), y: parseFloat(arrow.style.top) })
      const inside = (p: { x: number; y: number }) => p.x < 140 + 30 && p.y > 380 - 26
      const draw = () => {
        now += 1000
        r.draw(view({ gapMs: 1400 }, { x: 0, y: 0 }, { x: -4000, y: 2500 }))
      }
      for (let i = 0; i < 20; i++) draw()
      expect(arrow.hidden).toBe(false)
      expect(inside(at())).toBe(false)
      expect(spy).toHaveBeenCalledTimes(1)
      // Al redimensionar se vuelve a medir: ya no hay nada ahí.
      where = rect(600, 0, 100, 100)
      window.dispatchEvent(new Event('resize'))
      draw()
      expect(spy).toHaveBeenCalledTimes(2)
      expect(inside(at())).toBe(true)
      r.destroy()
      window.dispatchEvent(new Event('resize'))
    },
  )

  it('sin sitio moviendo un solo eje, se aparta en los dos', () => {
    // Esquina ocupada en L: hacia un lado y hacia arriba sigue habiendo mando.
    const boxes = [
      { x0: 0, y0: 380, x1: 300, y1: 500 },
      { x0: 0, y0: 200, x1: 100, y1: 500 },
    ]
    const p = avoidBoxes({ x: 40, y: 460 }, boxes, 800, 500)
    const hit = boxes.some((b) => p.x + 30 > b.x0 && p.x - 30 < b.x1 && p.y + 26 > b.y0 && p.y - 26 < b.y1)
    expect(hit).toBe(false)
  })
})
