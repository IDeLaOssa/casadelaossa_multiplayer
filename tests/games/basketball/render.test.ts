import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Avatar } from '../../../src/core/types'
import { FRAMES } from '../../../src/games/court/anim'
import { BALL_R, COURT_H, COURT_W, PLAYER_R } from '../../../src/games/basketball/config'
import type { BcView } from '../../../src/games/basketball/controller'
import { initialWorld } from '../../../src/games/basketball/physics'
import {
  AVATAR_H,
  COURT_MARGIN,
  COURT_COLORS,
  ballScale,
  createCourtRenderer,
  defaultAvatar,
  sceneLayout,
} from '../../../src/games/basketball/render'
import type { Side } from '../../../src/games/basketball/types'

const view = (side: Side, f: (w: BcView['world']) => void = () => {}, canBlock = false): BcView => {
  const world = initialWorld()
  f(world)
  return { world, mySide: side, waiting: false, transport: 'p2p', rttMs: 40, canBlock }
}

const AV: Avatar = { skin: 3, hair: 2, hairColor: '#c2461f', shirt: '#2f6fdb', shorts: '#f4f1e8', number: 9, shoes: 2 }

describe('colores y avatares del baloncesto', () => {
  it('mi jugador y el rival tienen colores distintos', () => {
    expect(COURT_COLORS.mine).not.toBe(COURT_COLORS.rival)
  })
  it('el avatar mide ~3,6 × PLAYER_R de alto', () => {
    expect(AVATAR_H).toBeGreaterThanOrEqual(3.4 * PLAYER_R)
    expect(AVATAR_H).toBeLessThanOrEqual(3.8 * PLAYER_R)
  })
  it('sin avatar hay uno por defecto con el color de su equipo', () => {
    expect(defaultAvatar('mine').shirt).not.toBe(defaultAvatar('rival').shirt)
  })
  it('el balón crece con la altura: escala 1 + z/300', () => {
    expect(ballScale(0)).toBe(1)
    expect(ballScale(150)).toBeCloseTo(1.5)
  })
})

describe('sceneLayout: sin giro por lado, los dos ven la pista igual', () => {
  it.each(['host', 'guest'] as const)('%s: posiciones = mundo', (side) => {
    const rival: Side = side === 'host' ? 'guest' : 'host'
    const v = view(side)
    const l = sceneLayout(v, side)
    expect(l.players.mine).toMatchObject({ x: v.world.players[side].x, y: v.world.players[side].y })
    expect(l.players.rival).toMatchObject({ x: v.world.players[rival].x, y: v.world.players[rival].y })
  })
  it('quien está más abajo se dibuja delante', () => {
    const v = view('host', (w) => {
      w.players.host = { ...w.players.host, x: 300, y: 300 }
      w.players.guest = { ...w.players.guest, x: 320, y: 330 }
    })
    const l = sceneLayout(v, 'host')
    expect(l.players.rival.depth).toBeGreaterThan(l.players.mine.depth)
  })
  it('el balón que lleva un jugador va encima de su cuerpo; en el aire, delante de todo', () => {
    const v = view('host', (w) => {
      w.players.host = { ...w.players.host, x: 300, y: 300 }
      w.owner = 'host'
    })
    expect(sceneLayout(v, 'host').ball.depth).toBeGreaterThan(sceneLayout(v, 'host').players.mine.depth)
    v.world.owner = null
    v.world.ball = { ...v.world.ball, z: 100 }
    expect(sceneLayout(v, 'host').ball.depth).toBeGreaterThan(sceneLayout(v, 'host').players.rival.depth)
  })
})

// ---- Phaser simulado ----
type Call = [string, ...unknown[]]
function fakeGraphics(log: Call[]) {
  const g: Record<string, unknown> = {}
  const chain: unknown = new Proxy(g, {
    get(_t, k: string) {
      return (...a: unknown[]) => {
        log.push([k, ...a])
        return chain
      }
    },
  })
  return chain
}
type FakeImage = { id: string; key: string; x: number; y: number; depth: number; alpha: number; rotation: number; originY: number; displayHeight: number }
type FakeText = { text: string; visible: boolean; x: number; y: number }
function fakePhaser() {
  const textures: string[] = []
  const images: FakeImage[] = []
  const texts: FakeText[] = []
  const log: Call[] = []
  let config: { width: number; height: number; scene: { create(this: unknown): void } } | null = null
  const destroy = vi.fn()
  const scene = {
    add: {
      graphics: () => fakeGraphics(log),
      text: (x: number, y: number, text: string) => {
        const t: FakeText = { text, visible: true, x, y }
        const api = {
          setOrigin: () => api,
          setDepth: () => api,
          setVisible(v: boolean) { t.visible = v; return api },
          setPosition(x2: number, y2: number) { t.x = x2; t.y = y2; return api },
          setText(s: string) { t.text = s; return api },
        }
        texts.push(t)
        return api
      },
      image: (x: number, y: number, key: string) => {
        const im: FakeImage = { id: key.replace(/-stand$/, ''), key, x, y, depth: 0, alpha: 1, rotation: 0, originY: 0.5, displayHeight: 0 }
        const api = {
          setOrigin(_x: number, oy: number) { im.originY = oy; return api },
          setDisplaySize(_w: number, h: number) { im.displayHeight = h; return api },
          setPosition(x2: number, y2: number) { im.x = x2; im.y = y2; return api },
          setDepth(d: number) { im.depth = d; return api },
          setAlpha(a: number) { im.alpha = a; return api },
          setTexture(k: string) { im.key = k; return api },
          setRotation(r: number) { im.rotation = r; return api },
        }
        images.push(im)
        return api
      },
    },
    textures: { addCanvas: (key: string) => { textures.push(key) } },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Game: vi.fn(function (this: unknown, c: typeof config) { config = c; return { destroy } }),
  }
  return { Phaser, textures, images, texts, log, destroy, create: () => config!.scene.create.call(scene), config: () => config! }
}

describe('createCourtRenderer con Phaser simulado', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('el lienzo es la pista más el margen', () => {
    const f = fakePhaser()
    createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    expect(f.config().width).toBe(COURT_W + 2 * COURT_MARGIN.x)
    expect(f.config().height).toBe(COURT_H + COURT_MARGIN.top + COURT_MARGIN.bottom)
  })

  it('crea una textura por postura de cada avatar (2 jugadores) y una imagen de pie para cada uno', () => {
    const f = fakePhaser()
    const onReady = vi.fn()
    createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host', onReady, { mine: AV, rival: null })
    f.create()
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(new Set(f.textures).size).toBe(2 * FRAMES.length)
    expect(f.images).toHaveLength(2)
    for (const im of f.images) {
      expect(im.key.endsWith('-stand')).toBe(true)
      expect(im.originY).toBeGreaterThan(0.85)
      expect(im.displayHeight).toBeGreaterThan(0)
    }
  })

  it('draw() coloca los pies en la posición del mundo más el margen', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'guest')
    f.create()
    r.draw(view('guest', (w) => {
      w.players.guest = { ...w.players.guest, x: 200, y: 300 }
      w.players.host = { ...w.players.host, x: 500, y: 400 }
    }))
    expect(f.images.find((i) => i.x === 200 + COURT_MARGIN.x && i.y === 300 + COURT_MARGIN.top)).toBeDefined()
    expect(f.images.find((i) => i.x === 500 + COURT_MARGIN.x && i.y === 400 + COURT_MARGIN.top)).toBeDefined()
  })

  it('al correr cambia de postura (zancadas)', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const now = vi.spyOn(performance, 'now')
    const seen = new Set<string>()
    for (let t = 0; t <= 800; t += 16) {
      now.mockReturnValue(t)
      r.draw(view('host', (w) => { w.players.host = { ...w.players.host, x: 100 + (300 * t) / 1000, y: 300 } }))
      seen.add(f.images.find((i) => i.id === 'bc-avatar-mine')!.key)
    }
    expect(seen).toContain('bc-avatar-mine-runA')
    expect(seen).toContain('bc-avatar-mine-runB')
  })

  const ballRadii = (log: Call[]) => log.filter((c) => c[0] === 'fillCircle' && typeof c[3] === 'number').map((c) => c[3] as number)

  it('el balón se dibuja más grande con z alto', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const radius = (z: number) => {
      f.log.length = 0
      r.draw(view('host', (w) => { w.owner = null; w.ball = { ...w.ball, z } }))
      return Math.max(...ballRadii(f.log.filter((c) => c[0] !== 'fillStyle')))
    }
    const lo = radius(0)
    const hi = radius(150)
    expect(hi).toBeGreaterThan(lo)
    expect(hi).toBeCloseTo(BALL_R * ballScale(150), 5)
  })

  it('el medidor solo se ve mientras alguien está en estado «shooting»', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const rects = (shooting: boolean) => {
      f.log.length = 0
      r.draw(view('host', (w) => { if (shooting) w.players.host = { ...w.players.host, state: 'shooting', meterMs: 300 } }))
      return f.log.filter((c) => c[0] === 'fillRect' && c[3] === METER_W).length
    }
    expect(rects(false)).toBe(0)
    expect(rects(true)).toBeGreaterThan(0)
  })

  it('«Saca de la línea de 3» solo aparece sobre mi jugador cuando mustClear es el mío', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const warn = () => f.texts.find((t) => t.text === 'Saca de la línea de 3')!
    r.draw(view('host'))
    expect(warn().visible).toBe(false)
    r.draw(view('host', (w) => { w.mustClear = 'guest' }))
    expect(warn().visible).toBe(false)
    r.draw(view('host', (w) => { w.mustClear = 'host' }))
    expect(warn().visible).toBe(true)
  })

  it('destroy() destruye el juego', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    r.destroy()
    expect(f.destroy).toHaveBeenCalledWith(true)
  })
})

const METER_W = 12
