import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Avatar } from '../../../src/core/types'
import { FRAMES } from '../../../src/games/court/anim'
import { BALL_R, COURT_H, PLAYER_R, RIM } from '../../../src/games/basketball/config'
import type { BcView } from '../../../src/games/basketball/controller'
import { initialWorld } from '../../../src/games/basketball/physics'
import {
  ARC_DOTS,
  AVATAR_H,
  BASKET_TEXT_MS,
  COURT_MARGIN,
  COURT_COLORS,
  ballScale,
  LABEL_MS,
  createCourtRenderer,
  defaultAvatar,
  meterModel,
  sceneLayout,
  shotArc,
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
type FakeText = { text: string; visible: boolean; x: number; y: number; alpha: number; color: string; originX?: number; width?: number; height?: number }
function fakePhaser() {
  const textures: string[] = []
  const images: FakeImage[] = []
  const texts: FakeText[] = []
  const log: Call[] = []
  let config: { width: number; height: number; scene: { create(this: unknown): void } } | null = null
  const destroy = vi.fn()
  const resize = vi.fn()
  const scene = {
    add: {
      graphics: () => fakeGraphics(log),
      text: (x: number, y: number, text: string) => {
        const t: FakeText = { text, visible: true, x, y, alpha: 1, color: '' }
        const api = {
          get width() { return t.width },
          get height() { return t.height },
          setOrigin(x: number) { t.originX = x; return api },
          setDepth: () => api,
          setScale: () => api,
          setVisible(v: boolean) { t.visible = v; return api },
          setPosition(x2: number, y2: number) { t.x = x2; t.y = y2; return api },
          setText(s: string) { t.text = s; return api },
          setAlpha(a: number) { t.alpha = a; return api },
          setColor(c: string) { t.color = c; return api },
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
    cameras: { main: { setZoom: vi.fn(), centerOn: vi.fn() } },
    textures: { addCanvas: (key: string) => { textures.push(key) } },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Game: vi.fn(function (this: unknown, c: typeof config) { config = c; return { destroy, scale: { resize } } }),
  }
  return { Phaser, textures, images, resize, texts, log, destroy, camera: scene.cameras.main, create: () => config!.scene.create.call(scene), config: () => config! }
}

describe('createCourtRenderer con Phaser simulado', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('el lienzo mide lo que su contenedor y se redimensiona con él (800 × 500 si aún no mide)', () => {
    let notify = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { notify = cb }
      observe() {}
      disconnect = disconnect
    })
    const unsized = fakePhaser()
    createCourtRenderer(unsized.Phaser as never, document.createElement('div'), 'host')
    expect([unsized.config().width, unsized.config().height]).toEqual([800, 500])

    const parent = document.createElement('div')
    let size = { w: 390, h: 664 }
    Object.defineProperty(parent, 'clientWidth', { get: () => size.w })
    Object.defineProperty(parent, 'clientHeight', { get: () => size.h })
    const f = fakePhaser()
    const renderer = createCourtRenderer(f.Phaser as never, parent, 'host')
    expect([f.config().width, f.config().height]).toEqual([390, 664])
    size = { w: 664, h: 390 }
    notify()
    expect(f.resize).toHaveBeenLastCalledWith(664, 390)
    renderer.destroy()
    expect(disconnect).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('crea una textura por postura de cada avatar (2 jugadores) y una imagen de pie para cada uno', () => {
    const f = fakePhaser()
    const onReady = vi.fn()
    createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host', onReady, { mine: AV, rival: null })
    f.create()
    expect(onReady).toHaveBeenCalledTimes(1)
    // Las posturas de andar y la de tiro (brazos arriba).
    expect(new Set(f.textures).size).toBe(2 * (FRAMES.length + 1))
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

  it('el medidor solo lo ve quien tira', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    const meters = (side: Side | null) => {
      f.log.length = 0
      r.draw(view('host', (w) => { if (side) w.players[side] = { ...w.players[side], state: 'shooting', meterMs: 300 } }))
      return f.log.filter((c) => c[0] === 'fillStyle' && c[1] === COURT_COLORS.meterBack).length
    }
    expect(meters(null)).toBe(0)
    expect(meters('guest')).toBe(0)
    expect(meters('host')).toBeGreaterThan(0)
  })

  it('el medidor se llena de 0 a 950 ms con la ventana en 620, y se encoge si te defienden', () => {
    const w = (guestX: number) =>
      view('host', (w) => {
        w.players.host = { ...w.players.host, x: 440, y: 350, state: 'shooting', meterMs: 475 }
        w.players.guest = { ...w.players.guest, x: guestX, y: 350 }
      }).world
    const free = meterModel(w(900), 'host')
    expect(free.v).toBeCloseTo(0.5, 9)
    expect((free.g0 + free.g1) / 2).toBeCloseTo(620 / 950, 9)
    const tight = meterModel(w(490), 'host')
    expect(tight.g1 - tight.g0).toBeLessThan(free.g1 - free.g0)
  })

  describe('rótulo al soltar', () => {
    const setup = (side: Side = 'host') => {
      const f = fakePhaser()
      const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
      f.create()
      const now = vi.spyOn(performance, 'now')
      const draw = (t: number, f2: (w: BcView['world']) => void = () => {}) => {
        now.mockReturnValue(t)
        r.draw(view('host', f2))
      }
      const shown = () => f.texts.filter((t) => t.visible).map((t) => t.text)
      const released = (timing: 'green' | 'early' | 'veryLate', contest: number) => (w: BcView['world']) => {
        w.shot = { n: 1, by: side, points: 2, make: true, from: { x: 600, y: 350 }, t: 10, T: 900, seed: 1, kind: 'jump', timing, contest }
      }
      return { draw, shown, released, f }
    }

    it('«¡Perfecto!» y «Libre» durante 900 ms', () => {
      const { draw, shown, released } = setup()
      draw(0)
      draw(100, released('green', 0))
      expect(shown()).toEqual(expect.arrayContaining(['¡Perfecto!', 'Libre']))
      draw(100 + LABEL_MS - 1, released('green', 0))
      expect(shown()).toContain('¡Perfecto!')
      draw(100 + LABEL_MS, released('green', 0))
      expect(shown()).not.toContain('¡Perfecto!')
      expect(shown()).not.toContain('Libre')
    })

    it('el rótulo va al lado contrario del aro, fuera del camino del balón', () => {
      const { draw, released, f } = setup()
      draw(0, (w) => { w.players.host = { ...w.players.host, x: 600, y: 350 }; released('green', 0)(w) })
      for (const t of f.texts.filter((t) => t.visible)) {
        expect(t.originX).toBe(1) // acaba en x y crece hacia la izquierda
        expect(t.x).toBeLessThanOrEqual(600 + COURT_MARGIN.x - BALL_R)
      }
    })

    it('pegado al borde inferior, las dos líneas del rótulo bajo los pies no se salen de la vista', () => {
      const f = fakePhaser()
      const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, undefined, () => ({
        insets: { top: 0, right: 0, bottom: 200, left: 0 },
        minSpan: Infinity,
      }))
      f.create()
      const now = vi.spyOn(performance, 'now')
      const draw = (t: number, shot: boolean) => {
        now.mockReturnValue(t)
        r.draw(view('host', (w) => {
          w.players.host = { ...w.players.host, x: 300, y: COURT_H - PLAYER_R }
          if (shot) w.shot = { n: 1, by: 'host', points: 2, make: true, from: { x: 300, y: 350 }, t: 10, T: 900, seed: 1, kind: 'jump', timing: 'early', contest: 0 }
        }))
      }
      draw(0, false)
      // Tan anchas que no caben al lado: van bajo los pies.
      for (const t of f.texts) Object.assign(t, { width: 2000, height: 40 })
      draw(100, true)
      const [judge, guard] = f.texts.filter((t) => t.visible && t.originX === 0.5)
      const zoom = vi.mocked(f.camera.setZoom).mock.lastCall![0] as number
      const centre = vi.mocked(f.camera.centerOn).mock.lastCall![1] as number
      // El canvas sin medir es de 800 × 500; `k` agranda el texto con la cámara lejos.
      const k = Math.max(1, Math.min(2, 0.75 / zoom))
      const bottom = centre + (500 / 2 - 200 - 8) / zoom
      expect(guard.y + (40 * k) / 2).toBeLessThanOrEqual(bottom + 1e-6)
      expect(guard.y - judge.y).toBeCloseTo(24 * k)
    })

    const trail = (log: Call[]) => log.filter((c) => c[0] === 'fillStyle' && c[1] === COURT_COLORS.meterHot && (c[2] as number) < 1).length
    it.each([
      [false, true],
      [true, false],
    ])('estela verde del tiro perfecto (movimiento reducido: %s → %s)', (reduced, visible) => {
      vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
      const { draw, released, f } = setup('guest') // sin medidor propio ni destello que pinten ese verde
      draw(0, released('green', 0))
      f.log.length = 0
      draw(500, released('green', 0))
      expect(trail(f.log) > 0).toBe(visible)
      vi.unstubAllGlobals()
    })

    it.each([
      ['early', 0.25, 'Un poco pronto', 'Punteado'],
      ['veryLate', 0.65, 'Muy tarde', 'Muy defendido'],
    ] as const)('%s con defensa %s', (timing, contest, label, def) => {
      const { draw, shown, released } = setup('guest')
      draw(0, released(timing, contest))
      expect(shown()).toEqual(expect.arrayContaining([label, def]))
    })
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

  describe('arco del tiro', () => {
    // Puntos del arco: círculos que no son el balón.
    const dots = (log: Call[]) => {
      const out: { color: number; r: number }[] = []
      let color = -1
      for (const c of log) {
        if (c[0] === 'fillStyle') color = c[1] as number
        else if (c[0] === 'fillCircle' && color !== COURT_COLORS.ball && color !== COURT_COLORS.shadow) out.push({ color, r: c[3] as number })
      }
      return out
    }
    const setup = () => {
      const f = fakePhaser()
      const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
      f.create()
      const draw = (f2: (w: BcView['world']) => void) => {
        f.log.length = 0
        r.draw(view('host', f2))
        return dots(f.log)
      }
      return { f, r, draw }
    }
    // A (440, 350) la ventana verde ronda 620 ms: 620 ms dentro; 60 ms fuera.
    const shooting = (meterMs: number, side: Side = 'host') => (w: BcView['world']) => {
      w.players[side] = { ...w.players[side], x: 440, y: 350, state: 'shooting', meterMs }
    }

    it('solo se ve cargando el tiro, y solo el mío', () => {
      const { draw } = setup()
      expect(draw(() => {})).toHaveLength(0)
      expect(draw(shooting(620))).toHaveLength(ARC_DOTS)
      expect(draw(shooting(620, 'guest'))).toHaveLength(0)
    })

    it('es verde con el medidor en la ventana y blanco fuera de ella', () => {
      const { draw } = setup()
      expect(new Set(draw(shooting(620)).map((d) => d.color))).toEqual(new Set([COURT_COLORS.meterGreen]))
      expect(new Set(draw(shooting(60)).map((d) => d.color))).toEqual(new Set([COURT_COLORS.needle]))
    })

    it('los puntos son más grandes en el medio y el último cae en el aro', () => {
      const { draw } = setup()
      const rs = draw(shooting(620)).map((d) => d.r)
      expect(rs[Math.floor(rs.length / 2)]).toBeGreaterThan(rs[0])
      expect(rs[Math.floor(rs.length / 2)]).toBeGreaterThan(rs[rs.length - 1])
      const arc = shotArc({ x: 440, y: 300 }, { x: RIM.x, y: RIM.y })
      expect(arc[arc.length - 1]).toMatchObject({ x: RIM.x, y: RIM.y })
      expect(Math.min(...arc.map((p) => p.y))).toBeLessThan(300)
    })

    it('no deja nada al soltar y no crea objetos de Phaser por fotograma', () => {
      const { f, draw } = setup()
      const imgs = f.images.length
      const txts = f.texts.length
      for (let i = 0; i < 20; i++) draw(shooting(620))
      expect(draw(() => {})).toHaveLength(0)
      expect(f.images).toHaveLength(imgs)
      expect(f.texts).toHaveLength(txts)
    })
  })

  describe('rótulo «+2/+3»', () => {
    const setup = () => {
      const f = fakePhaser()
      const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
      f.create()
      const now = vi.spyOn(performance, 'now')
      const label = () => f.texts.find((t) => /^\+[23]$/.test(t.text))!
      const draw = (t: number, lastBasket: BcView['lastBasket']) => {
        now.mockReturnValue(t)
        r.draw({ ...view('host'), lastBasket })
      }
      return { f, label, draw }
    }
    afterEach(() => vi.unstubAllGlobals())

    it('«+3» tras un triple y «+2» tras una de dos; desaparece pasado su tiempo', () => {
      const { label, draw } = setup()
      draw(0, null)
      expect(label().visible).toBe(false)
      draw(100, { n: 1, by: 'host', points: 3 })
      expect(label().text).toBe('+3')
      expect(label().visible).toBe(true)
      draw(100 + BASKET_TEXT_MS - 1, { n: 1, by: 'host', points: 3 })
      expect(label().visible).toBe(true)
      draw(100 + BASKET_TEXT_MS, { n: 1, by: 'host', points: 3 })
      expect(label().visible).toBe(false)
      draw(5000, { n: 2, by: 'guest', points: 2 })
      expect(label().text).toBe('+2')
      expect(label().visible).toBe(true)
    })

    it('sube y se desvanece; sin acumular objetos (un único rótulo reutilizado)', () => {
      const { f, label, draw } = setup()
      const n = f.texts.length
      draw(0, { n: 1, by: 'host', points: 2 })
      const y0 = label().y
      draw(500, { n: 1, by: 'host', points: 2 })
      expect(label().y).toBeLessThan(y0)
      draw(BASKET_TEXT_MS - 100, { n: 1, by: 'host', points: 2 })
      expect(label().alpha).toBeLessThan(1)
      for (let i = 2; i < 12; i++) draw(i * 3000, { n: i, by: 'host', points: 3 })
      expect(f.texts).toHaveLength(n)
    })

    it('con movimiento reducido no sube ni se desvanece, pero se ve', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      const { label, draw } = setup()
      draw(0, { n: 1, by: 'host', points: 3 })
      const y0 = label().y
      draw(900, { n: 1, by: 'host', points: 3 })
      expect(label().visible).toBe(true)
      expect(label().y).toBe(y0)
      expect(label().alpha).toBe(1)
    })
  })

  it('destroy() destruye el juego', () => {
    const f = fakePhaser()
    const r = createCourtRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    r.destroy()
    expect(f.destroy).toHaveBeenCalledWith(true)
  })
})

