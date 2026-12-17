import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FRAMES } from '../../../src/games/futsal/anim'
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
} from '../../../src/games/futsal/render'
import { SCREEN_H, SCREEN_W, worldToScreen } from '../../../src/games/futsal/screen'
import type { Side } from '../../../src/games/futsal/types'

const view = (side: Side, f: (w: FsView['world']) => void = () => {}): FsView => {
  const world = initialWorld()
  f(world)
  return { world, mySide: side, waiting: false, transport: 'p2p', rttMs: 40 }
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
function fakePhaser() {
  const textures: string[] = []
  const images: FakeImage[] = []
  const log: Call[] = []
  let config: { width: number; height: number; scene: { create(this: unknown): void } } | null = null
  const destroy = vi.fn()
  const scene = {
    add: {
      graphics: () => fakeGraphics(log),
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
    cameras: { main: { setScroll: vi.fn() } },
  }
  const Phaser = {
    AUTO: 0,
    Scale: { FIT: 1, CENTER_BOTH: 1 },
    Game: vi.fn(function (this: unknown, c: typeof config) { config = c; return { destroy } }),
  }
  return { Phaser, textures, images, log, scene, destroy, create: () => config!.scene.create.call(scene), config: () => config! }
}

describe('createPitchRenderer con Phaser simulado', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('el lienzo es horizontal: el campo de 1000 × 600 más el margen', () => {
    const f = fakePhaser()
    createPitchRenderer(f.Phaser as never, document.createElement('div'), 'host')
    expect(f.config().width).toBe(SCREEN_W + 2 * PITCH_MARGIN.x)
    expect(f.config().height).toBe(SCREEN_H + PITCH_MARGIN.top + PITCH_MARGIN.bottom)
    expect(f.config().width).toBeGreaterThan(f.config().height)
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
