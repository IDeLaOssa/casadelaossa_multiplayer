import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FRAMES } from '../../../src/games/court/anim'
import { PARTICLE_R } from '../../../src/games/court/juice'
import type { Avatar } from '../../../src/core/types'
import { FIELD_H, FIELD_W, PLAYER_R, keeperY } from '../../../src/games/futsal/config'
import type { FsView } from '../../../src/games/futsal/controller'
import { initialWorld } from '../../../src/games/futsal/physics'
import {
  AVATAR_H,
  PITCH_COLORS,
  PITCH_MARGIN,
  createPitchRenderer,
  defaultAvatar,
  keeperAvatar,
  sceneLayout,
  shotArrow,
  GOAL_TEXT_MS,
  TRAIL_MAX,
} from '../../../src/games/futsal/render'
import { SCREEN_W, worldToScreen } from '../../../src/games/futsal/screen'
import type { Side } from '../../../src/games/futsal/types'

const view = (side: Side, f: (w: FsView['world']) => void = () => {}): FsView => {
  const world = initialWorld()
  f(world)
  return { world, mySide: side, waiting: false, transport: 'p2p', rttMs: 40, aim: null }
}

const AV: Avatar = { skin: 3, hair: 2, hairColor: '#c2461f', shirt: '#2f6fdb', shorts: '#f4f1e8', number: 9, shoes: 2 }

describe('colores y avatares del fútbol sala', () => {
  it('mi jugador, el rival y los porteros tienen colores distintos', () => {
    const cs = [PITCH_COLORS.mine, PITCH_COLORS.rival, PITCH_COLORS.keeper]
    expect(new Set(cs).size).toBe(3)
  })

  it('el avatar mide ~2,6 × PLAYER_R de alto', () => {
    expect(AVATAR_H).toBeGreaterThanOrEqual(3.4 * PLAYER_R)
    expect(AVATAR_H).toBeLessThanOrEqual(3.8 * PLAYER_R)
  })

  it('sin avatar hay uno por defecto, determinista y con el color de su equipo', () => {
    expect(defaultAvatar('mine')).toEqual(defaultAvatar('mine'))
    expect(defaultAvatar('mine').shirt).not.toBe(defaultAvatar('rival').shirt)
  })

  it('los porteros llevan equipación propia, fija y distinta de los jugadores por defecto', () => {
    expect(keeperAvatar('mine')).toEqual(keeperAvatar('mine'))
    const shirts = new Set([keeperAvatar('mine').shirt, keeperAvatar('rival').shirt, defaultAvatar('mine').shirt, defaultAvatar('rival').shirt])
    expect(shirts.size).toBe(4)
  })
})

describe('sceneLayout: posiciones en pantalla y orden de dibujo', () => {
  it.each(['host', 'guest'] as const)('%s: jugadores, porteros y balón en el mapeo horizontal', (side) => {
    const rival: Side = side === 'host' ? 'guest' : 'host'
    const v = view(side)
    const l = sceneLayout(v, side)
    const w = v.world
    expect(l.players.mine).toMatchObject(worldToScreen(w.players[side], side))
    expect(l.players.rival).toMatchObject(worldToScreen(w.players[rival], side))
    expect(l.ball).toMatchObject(worldToScreen(w.ball, side))
    // Mi portero a la izquierda, el rival a la derecha.
    expect(l.keepers.mine).toMatchObject(worldToScreen({ x: w.keepers[side].x, y: keeperY(side) }, side))
    expect(l.keepers.mine.x).toBeLessThan(SCREEN_W / 2)
    expect(l.keepers.rival.x).toBeGreaterThan(SCREEN_W / 2)
  })

  it('quien está más abajo en pantalla se dibuja delante', () => {
    const v = view('host', (w) => {
      w.players.host = { ...w.players.host, x: 300, y: 500 } // pantalla y = 300
      w.players.guest = { ...w.players.guest, x: 320, y: 520 } // pantalla y = 320
    })
    const l = sceneLayout(v, 'host')
    expect(l.players.rival.depth).toBeGreaterThan(l.players.mine.depth)
  })

  it('el balón que lleva un jugador va encima de su cuerpo aunque esté detrás de sus pies', () => {
    const v = view('host', (w) => {
      w.players.host = { ...w.players.host, x: 300, y: 500 }
      // Encarando arriba en pantalla (−x en el mundo del anfitrión): balón por encima de los pies.
      w.ball = { ...w.ball, x: 300 - PLAYER_R - 10, y: 500 }
      w.owner = 'host'
    })
    const l = sceneLayout(v, 'host')
    expect(l.ball.y).toBeLessThan(l.players.mine.y)
    expect(l.ball.depth).toBeGreaterThan(l.players.mine.depth)
    // Pero no por encima de un rival que esté delante.
    v.world.players.guest = { ...v.world.players.guest, x: 340, y: 500 }
    expect(sceneLayout(v, 'host').ball.depth).toBeLessThan(sceneLayout(v, 'host').players.rival.depth)
  })

  it('un balón suelto se ordena por su y de pantalla', () => {
    const v = view('guest', (w) => {
      w.owner = null
      w.players.guest = { ...w.players.guest, x: FIELD_W - 300, y: 400 } // pantalla y = 300
      w.ball = { ...w.ball, x: FIELD_W - 250, y: 400 } // pantalla y = 250: detrás
    })
    const l = sceneLayout(v, 'guest')
    expect(l.ball.depth).toBeLessThan(l.players.mine.depth)
  })
})

// ---- Phaser simulado ----
type Call = [string, ...unknown[]]
function fakeGraphics(log: Call[]) {
  const g: Record<string, unknown> = {}
  const chain = new Proxy(g, {
    get(_t, k: string) {
      if (k === 'depth') return g.depth
      return (...a: unknown[]) => {
        log.push([k, ...a])
        if (k === 'setDepth') g.depth = a[0]
        return chain
      }
    },
  })
  return chain
}
type FakeImage = { id: string; key: string; x: number; y: number; depth: number; alpha: number; rotation: number; originY: number; displayHeight: number }
type FakeText = { text: string; visible: boolean; alpha: number; scale: number; color: string; depth: number }
function fakePhaser() {
  const texts: FakeText[] = []
  let graphicsCount = 0
  const textures: string[] = []
  const images: FakeImage[] = []
  const log: Call[] = []
  let config: { width: number; height: number; scene: { create(this: unknown): void } } | null = null
  const destroy = vi.fn()
  const resize = vi.fn()
  const scene = {
    add: {
      graphics: () => {
        graphicsCount++
        return fakeGraphics(log)
      },
      text: (_x: number, _y: number, text: string, style: { color?: string }) => {
        const t: FakeText = { text, visible: true, alpha: 1, scale: 1, color: style?.color ?? '', depth: 0 }
        const api = {
          setOrigin() { return api },
          setPosition() { return api },
          setDepth(d: number) { t.depth = d; return api },
          setVisible(v: boolean) { t.visible = v; return api },
          setAlpha(a: number) { t.alpha = a; return api },
          setScale(k: number) { t.scale = k; return api },
          setColor(c: string) { t.color = c; return api },
          setText(x: string) { t.text = x; return api },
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
    cameras: { main: { setZoom: vi.fn(), centerOn: vi.fn() } },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Game: vi.fn(function (this: unknown, c: typeof config) { config = c; return { destroy, scale: { resize } } }),
  }
  return { Phaser, textures, images, resize, centerOn: scene.cameras.main.centerOn, texts, graphics: () => graphicsCount, log, scene, destroy, create: () => config!.scene.create.call(scene), config: () => config! }
}

describe('createPitchRenderer con Phaser simulado', () => {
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
    createPitchRenderer(unsized.Phaser as never, document.createElement('div'), 'host')
    expect([unsized.config().width, unsized.config().height]).toEqual([800, 500])

    const parent = document.createElement('div')
    let size = { w: 390, h: 664 }
    Object.defineProperty(parent, 'clientWidth', { get: () => size.w })
    Object.defineProperty(parent, 'clientHeight', { get: () => size.h })
    const f = fakePhaser()
    const renderer = createPitchRenderer(f.Phaser as never, parent, 'host')
    expect([f.config().width, f.config().height]).toEqual([390, 664])
    size = { w: 664, h: 390 }
    notify()
    expect(f.resize).toHaveBeenLastCalledWith(664, 390)
    renderer.destroy()
    expect(disconnect).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('crea las posturas de cada avatar (2 jugadores y 2 porteros) y una imagen de pie para cada uno', () => {
    const f = fakePhaser()
    const onReady = vi.fn()
    createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', onReady, { mine: AV, rival: null })
    f.create()
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(new Set(f.textures).size).toBe(4 * FRAMES.length)
    expect(f.images).toHaveLength(4)
    expect(f.images.every((im) => im.key.endsWith('-stand'))).toBe(true)
    for (const im of f.images) {
      expect(im.displayHeight).toBeGreaterThan(0)
      expect(im.originY).toBeGreaterThan(0.85) // pies (no el centro) en la posición
    }
  })

  it('draw() coloca a cada avatar con los pies en su posición de pantalla y ordena por y', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'guest', undefined, { mine: AV, rival: AV })
    f.create()
    const v = view('guest', (w) => {
      w.players.guest = { ...w.players.guest, x: 200, y: 300 }
      w.players.host = { ...w.players.host, x: 100, y: 700 }
    })
    r.draw(v)
    const at = (p: { x: number; y: number }) => {
      const s = worldToScreen(p, 'guest')
      return { x: s.x + PITCH_MARGIN.x, y: s.y + PITCH_MARGIN.top }
    }
    const me = f.images.find((i) => i.x === at(v.world.players.guest).x && i.y === at(v.world.players.guest).y)
    const rv = f.images.find((i) => i.x === at(v.world.players.host).x && i.y === at(v.world.players.host).y)
    expect(me).toBeDefined()
    expect(rv).toBeDefined()
    // El rival está más abajo en pantalla (y = FIELD_W − 100 = 500 frente a 400): delante.
    expect(rv!.depth).toBeGreaterThan(me!.depth)
  })

  it('el jugador descolocado parpadea', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const alphas = new Set<number>()
    const now = vi.spyOn(performance, 'now')
    for (let t = 0; t < 400; t += 45) {
      now.mockReturnValue(t)
      r.draw(view('host', (w) => { w.players.host = { ...w.players.host, state: 'stunned', stateMs: 300 } }))
      alphas.add(f.images.find((i) => i.id === 'fs-avatar-mine')!.alpha)
    }
    expect(alphas.size).toBe(2)
  })

  it('al correr cambia de postura (zancadas) y al soltar el chute da una patada', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const now = vi.spyOn(performance, 'now')
    const mine = () => f.images.find((i) => i.id === 'fs-avatar-mine')!
    const seen = new Set<string>()
    for (let t = 0; t <= 800; t += 16) {
      now.mockReturnValue(t)
      // El anfitrión avanza hacia la portería rival (y decrece): en pantalla va a la derecha.
      r.draw(view('host', (w) => { w.players.host = { ...w.players.host, y: 800 - (300 * t) / 1000 } }))
      seen.add(mine().key)
    }
    expect(seen).toContain('fs-avatar-mine-runA')
    expect(seen).toContain('fs-avatar-mine-runB')
    expect(mine().rotation).toBeGreaterThan(0) // inclinado hacia donde corre
    // Carga y suelta el chute (el balón ya no es suyo): patada.
    now.mockReturnValue(2000)
    r.draw(view('host', (w) => { w.players.host = { ...w.players.host, y: 560, charging: true, charge: 0.5 }; w.owner = 'host' }))
    now.mockReturnValue(2016)
    r.draw(view('host', (w) => { w.players.host = { ...w.players.host, y: 560, charging: false }; w.owner = null }))
    expect(mine().key).toBe('fs-avatar-mine-kick')
  })

  const fills = (f: ReturnType<typeof fakePhaser>) => f.log.filter((c) => c[0] === 'fillPoints')
  const charging = (side: Side, charge: number, ch = true) =>
    view(side, (w) => {
      w.players[side] = { ...w.players[side], charging: ch, charge }
      w.owner = side
    })

  it('cargando el chute dibuja una flecha cuya longitud crece con la carga; sin carga no hay flecha', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    r.draw(charging('host', 0))
    expect(fills(f)).toHaveLength(0)
    const reach = (charge: number) => {
      f.log.length = 0
      r.draw(charging('host', charge))
      const pts = fills(f)[0][1] as { x: number; y: number }[]
      return Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
    }
    const short = reach(0.2)
    const long = reach(1)
    expect(long).toBeGreaterThan(short + 40)
    // El rival cargando no dibuja mi flecha.
    f.log.length = 0
    r.draw(charging('guest', 1))
    expect(fills(f)).toHaveLength(0)
  })

  it('la flecha sigue el apuntado del ratón: con el puntero a 45° sale girada 20° respecto al encare', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const base = view('host', (w) => {
      w.players.host = { ...w.players.host, x: 300, y: 560, fx: 0, fy: -1, charging: true, charge: 0.6 }
      w.owner = 'host'
    })
    /** Ángulo (°) de la flecha dibujada: de la media de sus puntos a la punta más lejana del jugador. */
    const arrowAngle = (v: FsView) => {
      f.log.length = 0
      r.draw(v)
      const pts = fills(f)[0][1] as { x: number; y: number }[]
      const at = worldToScreen({ x: 300, y: 560 }, 'host')
      const tip = pts.reduce((a, b) => (Math.hypot(b.x - at.x, b.y - at.y) > Math.hypot(a.x - at.x, a.y - at.y) ? b : a))
      return (Math.atan2(tip.y - at.y, tip.x - at.x) * 180) / Math.PI
    }
    const straight = arrowAngle({ ...base, aim: null })
    const rad = Math.PI / 180
    const aim = { x: 300 + 200 * Math.sin(45 * rad), y: 560 - 200 * Math.cos(45 * rad) }
    const aimed = arrowAngle({ ...base, aim })
    expect(Math.abs(aimed - straight)).toBeGreaterThan(19)
    expect(Math.abs(aimed - straight)).toBeLessThan(21)
  })

  it('shotArrow apunta hacia donde encara en pantalla y es nula sin carga', () => {
    expect(shotArrow({ x: 100, y: 100 }, { x: 1, y: 0 }, 0)).toBeNull()
    const a = shotArrow({ x: 100, y: 100 }, { x: 1, y: 0 }, 0.5)!
    expect(Math.min(...a.map((p) => p.x))).toBeGreaterThan(100)
    expect(Math.max(...a.map((p) => p.x))).toBeGreaterThan(Math.min(...a.map((p) => p.x)) + 30)
    const up = shotArrow({ x: 100, y: 100 }, { x: 0, y: -1 }, 0.5)!
    expect(Math.max(...up.map((p) => p.y))).toBeLessThan(100)
  })

  const goal = (n: number, by: Side): FsView => ({ ...view('host'), lastGoal: { n, by } })

  it('«¡GOL!» aparece al cambiar lastGoal y desaparece tras su duración', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const now = vi.spyOn(performance, 'now')
    const label = () => f.texts.find((t) => t.text === '¡GOL!')!
    now.mockReturnValue(0)
    r.draw(view('host'))
    expect(label().visible).toBe(false)
    r.draw(goal(1, 'host'))
    expect(label().visible).toBe(true)
    now.mockReturnValue(GOAL_TEXT_MS - 50)
    r.draw(goal(1, 'host'))
    expect(label().visible).toBe(true)
    now.mockReturnValue(GOAL_TEXT_MS + 50)
    r.draw(goal(1, 'host'))
    expect(label().visible).toBe(false)
    // Un gol del rival vuelve a mostrarlo, con otro color.
    const mine = label().color
    now.mockReturnValue(5000)
    r.draw(goal(2, 'guest'))
    expect(label().visible).toBe(true)
    expect(label().color).not.toBe(mine)
  })

  it('con movimiento reducido el rótulo no se anima (sin escala ni fundido) pero se ve', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const now = vi.spyOn(performance, 'now')
    const label = () => f.texts.find((t) => t.text === '¡GOL!')!
    now.mockReturnValue(0)
    r.draw(view('host'))
    for (const t of [10, 300, GOAL_TEXT_MS - 100]) {
      now.mockReturnValue(t)
      r.draw(goal(1, 'host'))
      expect(label()).toMatchObject({ visible: true, scale: 1, alpha: 1 })
    }
    vi.unstubAllGlobals()
  })

  it('con el balón rápido deja una estela de ≤ TRAIL_MAX puntos y no acumula objetos en 1000 frames', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
    f.create()
    const now = vi.spyOn(performance, 'now')
    const before = f.graphics()
    const imgs = f.images.length
    let maxTrail = 0
    for (let i = 0; i < 1000; i++) {
      now.mockReturnValue(i * 16)
      f.log.length = 0
      r.draw(view('host', (w) => { w.ball = { x: 300, y: 900 - (i % 700), vx: 0, vy: -900 }; w.owner = null }))
      maxTrail = Math.max(maxTrail, f.log.filter((c) => c[0] === 'lineBetween').length + 1)
    }
    expect(f.graphics()).toBe(before)
    expect(f.images).toHaveLength(imgs)
    expect(f.texts.length).toBeLessThanOrEqual(1)
    expect(TRAIL_MAX).toBeLessThanOrEqual(12)
    expect(maxTrail).toBeGreaterThan(5)
    expect(maxTrail).toBeLessThanOrEqual(TRAIL_MAX)
  })

  it.each(['host', 'guest'] as const)('%s: la flecha sigue el apuntado táctil hasta 35°', (side) => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), side, undefined, { mine: null, rival: null })
    f.create()
    const base = view(side, (w) => {
      w.players[side] = { ...w.players[side], x: 300, y: 500, charging: true, charge: 0.6 }
      w.owner = side
    })
    const angle = (v: FsView) => {
      f.log.length = 0
      r.draw(v)
      const pts = fills(f)[0]![1] as { x: number; y: number }[]
      const at = worldToScreen({ x: 300, y: 500 }, side)
      const tip = pts.reduce((a, b) => (Math.hypot(b.x - at.x, b.y - at.y) > Math.hypot(a.x - at.x, a.y - at.y) ? b : a))
      return (Math.atan2(tip.y - at.y, tip.x - at.x) * 180) / Math.PI
    }
    const straight = angle(base)
    // Arrastre hacia abajo en pantalla: el mundo de cada lado es distinto, la flecha baja en ambos.
    const aimDir = side === 'host' ? { x: 1, y: 0 } : { x: -1, y: 0 }
    expect(angle({ ...base, aimDir }) - straight).toBeCloseTo(35, 4)
  })

  describe('sensación (sacudida, micropausa y partículas)', () => {
    const setup = () => {
      const f = fakePhaser()
      const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, { mine: null, rival: null })
      f.create()
      const now = vi.spyOn(performance, 'now').mockReturnValue(0)
      return { f, r, now }
    }
    const center = (f: ReturnType<typeof fakePhaser>) => vi.mocked(f.centerOn).mock.calls.at(-1) as unknown as [number, number]
    const scored: FsView = { ...view('host'), lastGoal: { n: 1, by: 'host' } }

    it('un gol congela el dibujo 90 ms y sacude la cámara sin moverla de sitio', () => {
      const { f, r, now } = setup()
      r.draw(view('host'))
      const cam = { ...r.camera()!.cam }
      const at = center(f)
      now.mockReturnValue(100)
      r.draw(scored)
      const player = () => ({ ...f.images.find((i) => i.id === 'fs-avatar-mine')! })
      const frozen = player()
      now.mockReturnValue(130)
      r.draw({ ...scored, world: { ...scored.world, players: { ...scored.world.players, host: { ...scored.world.players.host, y: 600 } } } })
      expect(player()).toEqual(frozen)
      expect(center(f)).not.toEqual(at)
      // La cámara que usa el apuntado no se sacude.
      expect(r.camera()!.cam).toEqual(cam)
      now.mockReturnValue(1000)
      r.draw(scored)
      expect(center(f)[0]).toBeCloseTo(r.camera()!.cam.x + PITCH_MARGIN.x, 6)
      expect(center(f)[1]).toBeCloseTo(r.camera()!.cam.y + PITCH_MARGIN.top, 6)
    })

    it('si dejan de llegar fotogramas (gol de oro), la sacudida y las partículas terminan solas', () => {
      const { f, r, now } = setup()
      r.draw(view('host'))
      now.mockReturnValue(100)
      r.draw(scored)
      const update = (f.config().scene as unknown as { update(): void }).update
      now.mockReturnValue(1000)
      f.log.length = 0
      update()
      expect(center(f)[0]).toBeCloseTo(r.camera()!.cam.x + PITCH_MARGIN.x, 6)
      expect(f.log.map((c) => c[0])).toEqual(['clear'])
    })

    it('un gol suelta partículas, como mucho 24', () => {
      const { f, r, now } = setup()
      r.draw(view('host'))
      now.mockReturnValue(100)
      f.log.length = 0
      r.draw(scored)
      const dots = () => f.log.filter((c) => c[0] === 'fillCircle' && c[3] === PARTICLE_R).length
      expect(dots()).toBeGreaterThan(0)
      expect(dots()).toBeLessThanOrEqual(24)
    })

    it('con movimiento reducido no hay nada de eso', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      const { f, r, now } = setup()
      r.draw(view('host'))
      const at = center(f)
      now.mockReturnValue(100)
      f.log.length = 0
      r.draw(scored)
      expect(center(f)[0]).toBeCloseTo(at[0], 6)
      expect(f.log.filter((c) => c[0] === 'fillCircle' && c[3] === PARTICLE_R)).toHaveLength(0)
      vi.unstubAllGlobals()
    })
  })

  it('destroy() destruye el juego', () => {
    const f = fakePhaser()
    const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host')
    f.create()
    r.destroy()
    expect(f.destroy).toHaveBeenCalledWith(true)
  })
})

it('FIELD_H > FIELD_W (el mundo sigue siendo vertical)', () => {
  expect(FIELD_H).toBeGreaterThan(FIELD_W)
})

describe('cámara según quién lleva el balón', () => {
  it('mira hacia la portería rival con el balón suelto o mío, y hacia la mía si lo lleva el rival', () => {
    const centerX = (owner: Side | null) => {
      const f = fakePhaser()
      const r = createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host', undefined, undefined, () => ({
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
        minSpan: 520,
      }))
      f.create()
      r.draw(view('host', (w) => { w.players.host = { ...w.players.host, x: FIELD_W / 2, y: FIELD_H / 2 }; w.ball = { x: FIELD_W / 2, y: FIELD_H / 2, vx: 0, vy: 0 }; w.owner = owner }))
      return f.centerOn.mock.calls.at(-1)![0] as number
    }
    expect(centerX(null) - centerX('guest')).toBeCloseTo(180, 0)
    expect(centerX('host')).toBeCloseTo(centerX(null), 0)
  })
})
