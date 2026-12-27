import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchSession } from '../../../src/core/contracts'
import type { BcView } from '../../../src/games/basketball/controller'
import { initialWorld } from '../../../src/games/basketball/physics'
import { createLocalSession } from '../../../src/games/local-session'
import { createKeyboardMouseInput } from '../../../src/input/keyboard-mouse'

// Phaser no se carga en jsdom: la capa de dibujo y la librería van mockeadas.
const renderer = { draw: vi.fn(), destroy: vi.fn() }
/** onReady del último campo creado: la escena de Phaser lo llama al dibujar el campo. */
let courtReady: (() => void) | null = null
const createCourtRenderer = vi.fn((_phaser: unknown, parent: HTMLElement, _side: string, onReady: () => void, _avatars?: unknown) => {
  parent.append(document.createElement('canvas'))
  courtReady = onReady
  return renderer
})
vi.mock('phaser', () => ({ Scale: {} }))
vi.mock('../../../src/games/basketball/render', () => ({ createCourtRenderer }))

// El controlador se sustituye para capturar la sesión que recibe y `onFrame`.
const ctl = {
  stop: vi.fn(),
  ready: vi.fn(),
  session: null as null | MatchSession,
  onFrame: null as null | ((v: BcView) => void),
}
vi.mock('../../../src/games/basketball/controller', () => ({
  startBasketball: (s: MatchSession, onFrame: (v: BcView) => void) => {
    ctl.session = s
    ctl.onFrame = onFrame
    return { stop: ctl.stop, ready: ctl.ready }
  },
}))

const { basketballModule } = await import('../../../src/games/basketball')
const { getGame } = await import('../../../src/games/registry')

/** Deja que terminen las cargas diferidas (import() de phaser y render). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(side: 'host' | 'guest', withMouse = false) {
  const pair = createLocalSession(basketballModule, { sync: true, hostName: 'Ana', guestName: 'Beto' })
  const container = document.createElement('div')
  document.body.append(container)
  const mouse = withMouse ? createKeyboardMouseInput(container) : null
  const game = basketballModule.mount(container, mouse ? { ...pair[side], input: mouse } : pair[side])
  return { container, game, mouse }
}

const view = (over: Partial<BcView> = {}): BcView => ({
  world: initialWorld(),
  mySide: 'host',
  waiting: false,
  transport: 'p2p',
  rttMs: 40,
  canBlock: false,
  ...over,
})

let now = 0
beforeEach(() => {
  vi.clearAllMocks()
  ctl.session = null
  ctl.onFrame = null
  courtReady = null
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('módulo del baloncesto', () => {
  it('está registrado como juego en tiempo real, sin opciones', () => {
    expect(getGame('basketball')).toBe(basketballModule)
    expect(basketballModule).toMatchObject({ id: 'basketball', name: 'Baloncesto', mode: 'realtime' })
    expect(basketballModule.options).toBeUndefined()
  })

  it('pinta el marcador «0 – 0» con los nombres, yo primero', () => {
    const host = setup('host')
    const hs = host.container.querySelector('.bc-score')!.textContent!
    expect(hs).toContain('0 – 0')
    expect(hs.indexOf('Ana')).toBeLessThan(hs.indexOf('Beto'))
    const guest = setup('guest')
    const gs = guest.container.querySelector('.bc-score')!.textContent!
    expect(gs.indexOf('Beto')).toBeLessThan(gs.indexOf('Ana'))
  })

  it('el marcador sigue los puntos con mis goles primero', () => {
    const { container } = setup('guest')
    const world = initialWorld()
    world.score = { host: 2, guest: 5 }
    ctl.onFrame!(view({ world, mySide: 'guest' }))
    expect(container.querySelector('.bc-score')!.textContent).toContain('5 – 2')
    expect(createCourtRenderer).not.toHaveBeenCalled()
  })

  it('el reloj empieza en «3:00», sigue clockMs en m:ss y muestra «CANASTA DE ORO»', () => {
    const { container } = setup('host')
    const clock = container.querySelector('.bc-clock')!
    expect(clock.textContent).toBe('3:00')
    const world = initialWorld()
    world.clockMs = 65_400
    ctl.onFrame!(view({ world }))
    expect(clock.textContent).toBe('1:06')
    world.clockMs = 0
    world.golden = true
    ctl.onFrame!(view({ world }))
    expect(clock.textContent).toBe('CANASTA DE ORO')
  })

  it('muestra «Esperando al rival…» solo mientras el View está en espera', () => {
    const { container } = setup('host')
    const wait = container.querySelector<HTMLElement>('.bc-wait')!
    expect(wait.getAttribute('role')).toBe('status')
    expect(wait.textContent).toBe('Esperando al rival…')
    expect(wait.hidden).toBe(true)
    ctl.onFrame!(view({ waiting: true }))
    expect(wait.hidden).toBe(false)
    ctl.onFrame!(view({ waiting: false }))
    expect(wait.hidden).toBe(true)
  })

  it('muestra «Cargando la pista…» hasta que llega Phaser', async () => {
    const { container } = setup('host')
    expect(container.querySelector('.bc-stage')!.textContent).toBe('Cargando la pista…')
    await flush()
    expect(container.querySelector('.bc-stage')!.textContent).toBe('')
  })

  it('el indicador de conexión dice transporte y latencia, sin aria-live', () => {
    const { container } = setup('host')
    const net = container.querySelector<HTMLElement>('.bc-net')!
    expect(net.textContent).toBe('— ms')
    expect(net.hasAttribute('aria-live')).toBe(false)
    expect(net.closest('[aria-live]')).toBeNull()
    ctl.onFrame!(view({ transport: 'p2p', rttMs: 40 }))
    expect(net.textContent).toBe('Directa · 40 ms')
    expect(net.dataset.level).toBe('ok')
    now += 600
    ctl.onFrame!(view({ transport: 'relay', rttMs: 280 }))
    expect(net.textContent).toBe('Relé · 280 ms')
    expect(net.dataset.level).toBe('bad')
    now += 600
    ctl.onFrame!(view({ transport: 'store', rttMs: 130 }))
    expect(net.textContent).toBe('Firestore · 130 ms')
    expect(net.dataset.level).toBe('warn')
    now += 600
    ctl.onFrame!(view({ transport: 'relay', rttMs: null }))
    expect(net.textContent).toBe('Relé · —')
  })

  it('el indicador de conexión se refresca como mucho dos veces por segundo', () => {
    const { container } = setup('host')
    const net = container.querySelector<HTMLElement>('.bc-net')!
    ctl.onFrame!(view({ rttMs: 40 }))
    expect(net.textContent).toBe('Directa · 40 ms')
    now += 100
    ctl.onFrame!(view({ rttMs: 90 }))
    expect(net.textContent).toBe('Directa · 40 ms')
    now += 400
    ctl.onFrame!(view({ rttMs: 90 }))
    expect(net.textContent).toBe('Directa · 90 ms')
  })

  it('en modo emuladores expone el transporte en data-transport de .bc-root; si no, no', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const a = setup('host')
    ctl.onFrame!(view({ transport: 'relay' }))
    expect(a.container.querySelector<HTMLElement>('.bc-root')!.dataset.transport).toBe('relay')
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    const b = setup('host')
    ctl.onFrame!(view({ transport: 'p2p' }))
    expect(b.container.querySelector<HTMLElement>('.bc-root')!.hasAttribute('data-transport')).toBe(false)
  })

  it('el pad táctil está en el DOM y sus botones tienen aria-label', () => {
    const { container } = setup('host')
    const pad = container.querySelector('.ct-touchpad')
    expect(pad).not.toBeNull()
    expect(pad!.querySelector('.ct-stick')).not.toBeNull()
    const labels = [...pad!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual(['Tirar', 'Crossover', 'Robar'])
  })

  it('la etiqueta del tercer botón es «Tapón» cuando canBlock y «Robar» si no', () => {
    const { container } = setup('host')
    const steal = container.querySelector<HTMLElement>('.ct-btn-steal')!
    expect(steal.textContent).toBe('Robar')
    ctl.onFrame!(view({ canBlock: true }))
    expect(steal.textContent).toBe('Tapón')
    expect(steal.getAttribute('aria-label')).toBe('Tapón')
    ctl.onFrame!(view({ canBlock: false }))
    expect(steal.textContent).toBe('Robar')
  })

  it('«Saca de la línea de 3» no sale en el DOM: lo dibuja la pista', () => {
    const { container } = setup('host')
    expect(container.textContent).not.toContain('Saca de la línea')
  })

  it('explica los controles de teclado y táctiles bajo el campo', () => {
    const { container } = setup('host')
    const help = container.querySelector('.bc-help')!
    expect(help.querySelector('.bc-help-keys')!.textContent).toContain('Espacio')
    expect(help.querySelector('.bc-help-keys')!.textContent).toContain('Shift')
    expect(help.querySelector('.bc-help-keys')!.textContent).toContain('Tapón')
    expect(help.querySelector('.bc-help-keys')!.textContent).toContain('Q')
    expect(help.querySelector('.bc-help-touch')!.textContent).toContain('Tirar')
  })

  it('el controlador recibe la entrada sumada de la sesión y del pad', () => {
    const { container } = setup('host', true)
    const steal = container.querySelector<HTMLElement>('.ct-btn-steal')!
    expect(ctl.session!.input.get('steal')).toBe(0)
    steal.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, bubbles: true }))
    expect(ctl.session!.input.get('steal')).toBe(1)
    steal.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, bubbles: true }))
    expect(ctl.session!.input.get('steal')).toBe(0)
  })

  it('tocar un botón del pad no cuenta como clic del ratón (no tira)', () => {
    const { container, mouse } = setup('host', true)
    const dribble = container.querySelector<HTMLElement>('.ct-btn-dribble')!
    dribble.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    expect(ctl.session!.input.get('action1')).toBe(0)
    expect(ctl.session!.input.get('dribble')).toBe(1)
    const stick = container.querySelector<HTMLElement>('.ct-stick')!
    stick.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 6, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    // Un clic en el campo sí tira.
    container.querySelector<HTMLElement>('.bc-stage')!.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(1)
  })

  it('un toque con el dedo en el campo no cuenta como clic (no carga el tiro); el ratón sí', () => {
    const { container, mouse } = setup('host', true)
    const stage = container.querySelector<HTMLElement>('.bc-stage')!
    stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 8, button: 0, pointerType: 'touch', bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, button: 0, pointerType: 'mouse', bubbles: true }))
    expect(mouse!.get('action1')).toBe(1)
  })

  it('la raíz es un grupo con nombre para el lector de pantalla', () => {
    const { container } = setup('host')
    const root = container.querySelector('.bc-root')!
    expect(root.getAttribute('role')).toBe('group')
    expect(root.getAttribute('aria-label')).toBe('Partido de baloncesto')
  })

  it('en modo emuladores, destroy() borra window.__bcView', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const { game } = setup('host')
    ctl.onFrame!(view())
    expect((window as unknown as { __bcView?: BcView }).__bcView).toBeDefined()
    game.destroy()
    expect('__bcView' in window).toBe(false)
  })

  it('crea el campo en .bc-stage y le pasa cada frame cuando ya está cargado', async () => {
    const { container } = setup('guest')
    await flush()
    expect(createCourtRenderer).toHaveBeenCalledTimes(1)
    expect(createCourtRenderer.mock.calls[0]![1]).toBe(container.querySelector('.bc-stage'))
    expect(createCourtRenderer.mock.calls[0]![2]).toBe('guest')
    // Los avatares de la sesión (los de la sesión local son null: el dibujo pone uno por defecto).
    expect(createCourtRenderer.mock.calls[0]![4]).toEqual({ mine: null, rival: null })
    const v = view({ mySide: 'guest' })
    ctl.onFrame!(v)
    expect(renderer.draw).toHaveBeenCalledWith(v)
  })

  it('marca listo el controlador solo cuando el campo está dibujado', async () => {
    const { game } = setup('host')
    await flush()
    expect(ctl.ready).not.toHaveBeenCalled()
    courtReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
    game.destroy()
    courtReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
  })

  it('preload() carga Phaser por adelantado', async () => {
    await expect(basketballModule.preload!()).resolves.toHaveProperty('Scale')
  })

  it('destroy() dos veces no falla, quita el DOM y para controlador, pad y Phaser', async () => {
    const { container, game } = setup('host')
    await flush()
    game.destroy()
    expect(() => game.destroy()).not.toThrow()
    expect(container.querySelector('.bc-root')).toBeNull()
    expect(container.querySelector('.ct-touchpad')).toBeNull()
    expect(ctl.stop).toHaveBeenCalledTimes(1)
    expect(renderer.destroy).toHaveBeenCalledTimes(1)
    ctl.onFrame!(view())
    expect(renderer.draw).not.toHaveBeenCalled()
  })

  it('destroy() antes de que termine la carga no llega a crear el campo', async () => {
    const { game } = setup('host')
    game.destroy()
    await flush()
    expect(createCourtRenderer).not.toHaveBeenCalled()
    expect(ctl.stop).toHaveBeenCalledTimes(1)
  })
})

describe('entrenamiento', () => {
  it('monta el mismo campo y mandos sin canal ni controlador de red, y se destruye', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const game = basketballModule.practice!(container, {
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

describe('entrenamiento sin «Robar»', () => {
  it('no hay botón ni se menciona en la ayuda; en la partida sí', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const robar = () => container.querySelector('.ct-btn-steal')
    const help = () => container.querySelector('.bc-help')!.textContent
    const game = basketballModule.practice!(container, {
      me: { uid: 'a', name: 'Ana', avatar: null, elo: 1200 },
      input: { get: () => 0, destroy: vi.fn() },
      options: {},
      exit: vi.fn(),
    })
    await flush()
    await new Promise((r) => setTimeout(r, 60))
    expect(robar()).toBeNull()
    expect(help()).not.toMatch(/Robar|Tapón/)
    game.destroy()
    const pair = createLocalSession(basketballModule, { sync: true, hostName: 'Ana', guestName: 'Beto' })
    const match = basketballModule.mount(container, pair.host)
    expect(robar()!.getAttribute('aria-label')).toBe('Robar')
    expect(help()).toContain('Robar')
    match.destroy()
  })
})
