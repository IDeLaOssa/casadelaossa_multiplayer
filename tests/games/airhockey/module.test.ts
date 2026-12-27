import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchSession } from '../../../src/core/contracts'
import { TABLE_H, TABLE_W } from '../../../src/games/airhockey/config'
import type { View } from '../../../src/games/airhockey/controller'
import { initialWorld, type Vec } from '../../../src/games/airhockey/physics'
import { createLocalSession } from '../../../src/games/local-session'

// Phaser no se carga en jsdom: la capa de dibujo y la librería van mockeadas.
const renderer = { draw: vi.fn(), destroy: vi.fn(), setLandscape: vi.fn() }
/** onReady de la última mesa creada: la escena de Phaser lo llama al dibujar la mesa. */
let tableReady: (() => void) | null = null
const createTableRenderer = vi.fn((_phaser: unknown, parent: HTMLElement, _side: string, onReady: () => void, _landscape?: boolean) => {
  parent.append(document.createElement('canvas'))
  tableReady = onReady
  return renderer
})
vi.mock('phaser', () => ({ Scale: {} }))
vi.mock('../../../src/games/airhockey/render', () => ({ createTableRenderer }))

// El controlador se sustituye para capturar `toWorld` y `onFrame`.
const ctl = {
  stop: vi.fn(),
  ready: vi.fn(),
  toWorld: null as null | ((p: Vec) => Vec),
  onFrame: null as null | ((v: View) => void),
}
vi.mock('../../../src/games/airhockey/controller', () => ({
  startAirHockey: (_s: MatchSession, toWorld: (p: Vec) => Vec, onFrame: (v: View) => void) => {
    ctl.toWorld = toWorld
    ctl.onFrame = onFrame
    return { stop: ctl.stop, ready: ctl.ready }
  },
}))

const { airhockeyModule } = await import('../../../src/games/airhockey')
const { getGame } = await import('../../../src/games/registry')

/** Deja que terminen las cargas diferidas (import() de phaser y render). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(side: 'host' | 'guest') {
  const pair = createLocalSession(airhockeyModule, { sync: true, hostName: 'Ana', guestName: 'Beto' })
  const container = document.createElement('div')
  document.body.append(container)
  const game = airhockeyModule.mount(container, pair[side])
  return { container, game }
}

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect

const view = (over: Partial<View> = {}): View => ({
  world: initialWorld(),
  mySide: 'host',
  waiting: false,
  transport: 'p2p',
  rttMs: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  ctl.toWorld = null
  ctl.onFrame = null
  tableReady = null
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllEnvs()
})

describe('módulo del air hockey', () => {
  it('está registrado como juego en tiempo real', () => {
    expect(getGame('airhockey')).toBe(airhockeyModule)
    expect(airhockeyModule).toMatchObject({ id: 'airhockey', name: 'Air hockey', mode: 'realtime' })
  })

  it('pinta el marcador «0 – 0» con los nombres, yo primero', () => {
    const host = setup('host')
    const score = host.container.querySelector('.ah-score')!
    expect(score.textContent).toContain('0 – 0')
    expect(score.textContent!.indexOf('Ana')).toBeLessThan(score.textContent!.indexOf('Beto'))
    const guest = setup('guest')
    const gs = guest.container.querySelector('.ah-score')!.textContent!
    expect(gs.indexOf('Beto')).toBeLessThan(gs.indexOf('Ana'))
  })

  it('el marcador sigue los goles antes de que Phaser esté listo, con mis goles primero', () => {
    const { container } = setup('guest')
    const world = initialWorld()
    world.score = { host: 2, guest: 5 }
    ctl.onFrame!(view({ world, mySide: 'guest' }))
    expect(container.querySelector('.ah-score')!.textContent).toContain('5 – 2')
    expect(createTableRenderer).not.toHaveBeenCalled()
  })

  it('muestra «Esperando al rival…» solo mientras el View está en espera', () => {
    const { container } = setup('host')
    const wait = container.querySelector<HTMLElement>('.ah-wait')!
    expect(wait.getAttribute('role')).toBe('status')
    expect(wait.textContent).toBe('Esperando al rival…')
    expect(wait.hidden).toBe(true)
    ctl.onFrame!(view({ waiting: true }))
    expect(wait.hidden).toBe(false)
    ctl.onFrame!(view({ waiting: false }))
    expect(wait.hidden).toBe(true)
  })

  it('en modo emuladores expone el transporte del View en data-transport de .ah-root', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const { container } = setup('host')
    const root = container.querySelector<HTMLElement>('.ah-root')!
    ctl.onFrame!(view({ transport: 'p2p' }))
    expect(root.dataset.transport).toBe('p2p')
    ctl.onFrame!(view({ transport: 'relay' }))
    expect(root.dataset.transport).toBe('relay')
  })

  it('fuera de modo emuladores no expone data-transport', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    const { container } = setup('host')
    ctl.onFrame!(view({ transport: 'p2p' }))
    expect(container.querySelector<HTMLElement>('.ah-root')!.hasAttribute('data-transport')).toBe(false)
  })

  describe('indicador de conexión', () => {
    let now = 0
    beforeEach(() => {
      now = 1000
      vi.spyOn(performance, 'now').mockImplementation(() => now)
    })
    afterEach(() => vi.restoreAllMocks())
    const net = (c: HTMLElement) => c.querySelector<HTMLElement>('.ah-net')!

    it('se ve siempre (también fuera de emuladores), sin aria-live, con «— ms» sin medida', () => {
      vi.stubEnv('VITE_USE_EMULATORS', 'false')
      const { container } = setup('host')
      const n = net(container)
      expect(n).not.toBeNull()
      expect(n.hasAttribute('aria-live')).toBe(false)
      expect(n.closest('[aria-live]')).toBeNull()
      ctl.onFrame!(view({ transport: 'p2p', rttMs: null }))
      expect(n.textContent).toBe('Directa · — ms')
    })

    it.each([
      ['p2p', 40.4, 'Directa · 40 ms', ''],
      ['relay', 280, 'Relé · 280 ms', 'ah-net-bad'],
      ['store', 130, 'Firestore · 130 ms', 'ah-net-warn'],
      ['p2p', 119.4, 'Directa · 119 ms', ''],
      ['relay', 120, 'Relé · 120 ms', 'ah-net-warn'],
      ['relay', 249, 'Relé · 249 ms', 'ah-net-warn'],
      ['relay', 250, 'Relé · 250 ms', 'ah-net-bad'],
    ] as const)('%s con %d ms → «%s» %s', (transport, rttMs, text, cls) => {
      const { container } = setup('host')
      ctl.onFrame!(view({ transport, rttMs }))
      const n = net(container)
      expect(n.textContent).toBe(text)
      expect(n.classList.contains('ah-net-warn')).toBe(cls === 'ah-net-warn')
      expect(n.classList.contains('ah-net-bad')).toBe(cls === 'ah-net-bad')
    })

    it('actualiza el texto como mucho 2 veces por segundo', () => {
      const { container } = setup('host')
      const n = net(container)
      ctl.onFrame!(view({ rttMs: 40 }))
      expect(n.textContent).toBe('Directa · 40 ms')
      now += 100
      ctl.onFrame!(view({ rttMs: 300, transport: 'relay' }))
      now += 300
      ctl.onFrame!(view({ rttMs: 300, transport: 'relay' }))
      expect(n.textContent).toBe('Directa · 40 ms')
      now += 100
      ctl.onFrame!(view({ rttMs: 300, transport: 'relay' }))
      expect(n.textContent).toBe('Relé · 300 ms')
      expect(n.classList.contains('ah-net-bad')).toBe(true)
    })

    it('en modo emuladores conserva data-transport en cada frame', () => {
      vi.stubEnv('VITE_USE_EMULATORS', 'true')
      const { container } = setup('host')
      const root = container.querySelector<HTMLElement>('.ah-root')!
      ctl.onFrame!(view({ transport: 'p2p' }))
      now += 10
      ctl.onFrame!(view({ transport: 'relay' }))
      expect(root.dataset.transport).toBe('relay')
    })
  })

  it('crea la mesa en .ah-stage y le pasa cada frame cuando ya está cargada', async () => {
    const { container } = setup('host')
    await flush()
    expect(createTableRenderer).toHaveBeenCalledTimes(1)
    expect(createTableRenderer.mock.calls[0]![1]).toBe(container.querySelector('.ah-stage'))
    expect(createTableRenderer.mock.calls[0]![2]).toBe('host')
    const v = view()
    ctl.onFrame!(v)
    expect(renderer.draw).toHaveBeenCalledWith(v)
  })

  it('marca listo el controlador solo cuando la mesa está dibujada', async () => {
    setup('host')
    expect(ctl.ready).not.toHaveBeenCalled()
    await flush()
    expect(createTableRenderer).toHaveBeenCalledTimes(1)
    expect(ctl.ready).not.toHaveBeenCalled()
    tableReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
  })

  it('la mesa dibujada después de destroy() no marca listo', async () => {
    const { game } = setup('host')
    await flush()
    game.destroy()
    tableReady!()
    expect(ctl.ready).not.toHaveBeenCalled()
  })

  it('preload() carga Phaser por adelantado', async () => {
    expect(typeof airhockeyModule.preload).toBe('function')
    await expect(airhockeyModule.preload!()).resolves.toHaveProperty('Scale')
  })

  it('toWorld usa el rectángulo del lienzo relativo al contenedor', async () => {
    const { container } = setup('host')
    await flush()
    const canvas = container.querySelector('canvas')!
    container.getBoundingClientRect = () => rect(100, 50, 800, 1000)
    canvas.getBoundingClientRect = () => rect(300, 70, 250, 450) // escala 0,5
    // El puntero llega en px del contenedor: (200, 20) es la esquina superior izquierda del lienzo.
    expect(ctl.toWorld!({ x: 200, y: 20 })).toEqual({ x: 0, y: 0 })
    expect(ctl.toWorld!({ x: 450, y: 470 })).toEqual({ x: TABLE_W, y: TABLE_H })
  })

  it('toWorld del invitado gira 180°: la esquina superior izquierda del lienzo es (TABLE_W, TABLE_H)', async () => {
    const { container } = setup('guest')
    await flush()
    const canvas = container.querySelector('canvas')!
    container.getBoundingClientRect = () => rect(0, 0, 800, 1000)
    canvas.getBoundingClientRect = () => rect(10, 20, 250, 450)
    expect(ctl.toWorld!({ x: 10, y: 20 })).toEqual({ x: TABLE_W, y: TABLE_H })
    expect(ctl.toWorld!({ x: 260, y: 470 })).toEqual({ x: 0, y: 0 })
  })

  /** pointerdown con su tipo (jsdom no tiene PointerEvent). */
  const pointer = (el: Element, pointerType: string) => {
    const e = new MouseEvent('pointerdown', { bubbles: true })
    Object.defineProperty(e, 'pointerType', { value: pointerType })
    el.dispatchEvent(e)
  }

  it.each(['host', 'guest'] as const)('con el dedo, el mazo de %s va 34 px hacia la portería rival; con ratón, no', async (side) => {
    const { container } = setup(side)
    await flush()
    const canvas = container.querySelector('canvas')!
    container.getBoundingClientRect = () => rect(0, 0, 250, 450)
    canvas.getBoundingClientRect = () => rect(0, 0, 250, 450) // escala 0,5
    // En pantalla, «arriba» es la portería rival para los dos: el invitado ve la mesa girada.
    const world = (px: Vec) => (side === 'host' ? { x: px.x * 2, y: px.y * 2 } : { x: TABLE_W - px.x * 2, y: TABLE_H - px.y * 2 })
    pointer(canvas, 'touch')
    expect(ctl.toWorld!({ x: 100, y: 300 })).toEqual(world({ x: 100, y: 266 }))
    // Junto al borde de abajo no hay desplazamiento: se puede defender la línea propia.
    expect(ctl.toWorld!({ x: 100, y: 445 })).toEqual(world({ x: 100, y: 445 }))
    pointer(canvas, 'mouse')
    expect(ctl.toWorld!({ x: 100, y: 300 })).toEqual(world({ x: 100, y: 300 }))
  })

  /** Finge el tamaño de la vista y devuelve cómo cambiarlo (como al girar el móvil). */
  function sized(w: number, h: number) {
    const size = { w, h }
    let notify = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { notify = cb }
      observe() {}
      disconnect() {}
    })
    const spies = [
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size.w),
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size.h),
    ]
    return {
      turn(w2: number, h2: number) {
        Object.assign(size, { w: w2, h: h2 })
        notify()
      },
      restore() {
        spies.forEach((s) => s.mockRestore())
        vi.unstubAllGlobals()
      },
    }
  }

  it.each(['host', 'guest'] as const)('apaisado: la mesa de %s se dibuja en horizontal y la entrada se gira con ella', async (side) => {
    const view = sized(664, 340)
    const { container } = setup(side)
    await flush()
    const root = container.querySelector<HTMLElement>('.ah-root')!
    expect(root.dataset.orient).toBe('landscape')
    expect(createTableRenderer.mock.calls[0]![4]).toBe(true)
    const canvas = container.querySelector('canvas')!
    container.getBoundingClientRect = () => rect(0, 0, 450, 250)
    canvas.getBoundingClientRect = () => rect(0, 0, 450, 250)
    // La esquina de arriba a la izquierda está junto a mi portería.
    expect(ctl.toWorld!({ x: 0, y: 0 })).toEqual(side === 'host' ? { x: 0, y: TABLE_H } : { x: TABLE_W, y: 0 })
    view.restore()
  })

  it('girar el móvil a mitad de partida cambia la mesa y no reinterpreta el último puntero', async () => {
    const view = sized(390, 664)
    const { container } = setup('host')
    await flush()
    const root = container.querySelector<HTMLElement>('.ah-root')!
    expect(root.dataset.orient).toBe('portrait')
    const canvas = container.querySelector('canvas')!
    container.getBoundingClientRect = () => rect(0, 0, 450, 450)
    canvas.getBoundingClientRect = () => rect(0, 0, 250, 450)
    pointer(canvas, 'mouse')
    expect(ctl.toWorld!({ x: 100, y: 300 })).toEqual({ x: 200, y: 600 })
    view.turn(664, 390)
    expect(root.dataset.orient).toBe('landscape')
    expect(renderer.setLandscape).toHaveBeenLastCalledWith(true)
    // Sin un puntero nuevo, el mazo se queda donde está.
    expect(ctl.toWorld!({ x: 100, y: 300 })).toBeNull()
    canvas.getBoundingClientRect = () => rect(0, 0, 450, 250)
    pointer(canvas, 'mouse')
    expect(ctl.toWorld!({ x: 0, y: 0 })).toEqual({ x: 0, y: TABLE_H })
    view.turn(390, 664)
    expect(root.dataset.orient).toBe('portrait')
    expect(renderer.setLandscape).toHaveBeenLastCalledWith(false)
    view.restore()
  })

  it('destroy() antes de que termine la carga diferida no llega a crear la mesa', async () => {
    const { container, game } = setup('host')
    game.destroy()
    await flush()
    expect(createTableRenderer).not.toHaveBeenCalled()
    expect(ctl.stop).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.ah-root')).toBeNull()
  })

  it('destroy() después de la carga destruye la mesa y para el controlador', async () => {
    const { container, game } = setup('host')
    await flush()
    game.destroy()
    expect(renderer.destroy).toHaveBeenCalledTimes(1)
    expect(ctl.stop).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.ah-root')).toBeNull()
    // Un frame tardío ya no dibuja.
    ctl.onFrame!(view())
    expect(renderer.draw).not.toHaveBeenCalled()
  })
})

describe('entrenamiento', () => {
  it('monta el mismo campo y mandos sin canal ni controlador de red, y se destruye', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const game = airhockeyModule.practice!(container, {
      me: { uid: 'a', name: 'Ana', avatar: null, elo: 1200 },
      input: { get: () => 0, destroy: vi.fn() },
      options: {},
      exit: vi.fn(),
    })
    await flush()
    expect(container.querySelector('canvas')).not.toBeNull()
    expect(container.textContent).toContain('Entrenamiento')
    expect(container.textContent).toContain('Ana')
    game.destroy()
    expect(container.children.length).toBe(0)
  })
})
