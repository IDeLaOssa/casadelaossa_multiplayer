import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchSession } from '../../../src/core/contracts'
import type { FsView } from '../../../src/games/futsal/controller'
import { initialWorld } from '../../../src/games/futsal/physics'
import { createLocalSession } from '../../../src/games/local-session'
import { createKeyboardMouseInput } from '../../../src/input/keyboard-mouse'

// Phaser no se carga en jsdom: la capa de dibujo y la librería van mockeadas.
/** Cámara fija del campo simulado: en el centro de la vista, (400, 250) a 0,5 px/u. */
const CAMERA = { cam: { x: 400, y: 250, zoom: 0.5 }, view: { w: 534, h: 312 } }
const renderer = { draw: vi.fn(), destroy: vi.fn(), camera: () => CAMERA }
/** onReady del último campo creado: la escena de Phaser lo llama al dibujar el campo. */
let pitchReady: (() => void) | null = null
const createPitchRenderer = vi.fn((_phaser: unknown, parent: HTMLElement, _side: string, onReady: () => void, _avatars?: unknown) => {
  parent.append(document.createElement('canvas'))
  pitchReady = onReady
  return renderer
})
vi.mock('phaser', () => ({ Scale: {} }))
vi.mock('../../../src/games/futsal/render', () => ({ createPitchRenderer }))

// El controlador se sustituye para capturar la sesión que recibe y `onFrame`.
const ctl = {
  stop: vi.fn(),
  ready: vi.fn(),
  session: null as null | MatchSession,
  onFrame: null as null | ((v: FsView) => void),
}
vi.mock('../../../src/games/futsal/controller', () => ({
  startFutsal: (s: MatchSession, onFrame: (v: FsView) => void) => {
    ctl.session = s
    ctl.onFrame = onFrame
    return { stop: ctl.stop, ready: ctl.ready }
  },
}))

const { futsalModule } = await import('../../../src/games/futsal')
const { getGame } = await import('../../../src/games/registry')

/** Deja que terminen las cargas diferidas (import() de phaser y render). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(side: 'host' | 'guest', withMouse = false) {
  const pair = createLocalSession(futsalModule, { sync: true, hostName: 'Ana', guestName: 'Beto' })
  const container = document.createElement('div')
  document.body.append(container)
  const mouse = withMouse ? createKeyboardMouseInput(container) : null
  const game = futsalModule.mount(container, mouse ? { ...pair[side], input: mouse } : pair[side])
  return { container, game, mouse }
}

const view = (over: Partial<FsView> = {}): FsView => ({
  world: initialWorld(),
  mySide: 'host',
  waiting: false,
  transport: 'p2p',
  rttMs: 40,
  aim: null,
  ...over,
})

let now = 0
beforeEach(() => {
  vi.clearAllMocks()
  ctl.session = null
  ctl.onFrame = null
  pitchReady = null
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('módulo del fútbol sala', () => {
  it('está registrado como juego en tiempo real con la opción «Porteros»', () => {
    expect(getGame('futsal')).toBe(futsalModule)
    expect(futsalModule).toMatchObject({ id: 'futsal', name: 'Fútbol sala', mode: 'realtime' })
    expect(futsalModule.options).toEqual([
      {
        key: 'keeper',
        label: 'Porteros',
        choices: [
          { value: 'normal', label: 'Normales' },
          { value: 'facil', label: 'Fáciles' },
          { value: 'dificil', label: 'Difíciles' },
        ],
      },
    ])
  })

  it('la primera opción de «Porteros» (la preseleccionada en el reto) es «Normales»', () => {
    expect(futsalModule.options![0]!.choices[0]!.value).toBe('normal')
    expect(createLocalSession(futsalModule).host.options.keeper).toBe('normal')
  })

  it('pinta el marcador «0 – 0» con los nombres, yo primero', () => {
    const host = setup('host')
    const hs = host.container.querySelector('.fs-score')!.textContent!
    expect(hs).toContain('0 – 0')
    expect(hs.indexOf('Ana')).toBeLessThan(hs.indexOf('Beto'))
    const guest = setup('guest')
    const gs = guest.container.querySelector('.fs-score')!.textContent!
    expect(gs.indexOf('Beto')).toBeLessThan(gs.indexOf('Ana'))
  })

  it('el marcador sigue los goles con mis goles primero', () => {
    const { container } = setup('guest')
    const world = initialWorld()
    world.score = { host: 2, guest: 5 }
    ctl.onFrame!(view({ world, mySide: 'guest' }))
    expect(container.querySelector('.fs-score')!.textContent).toContain('5 – 2')
    expect(createPitchRenderer).not.toHaveBeenCalled()
  })

  it('el reloj empieza en «3:00», sigue clockMs en m:ss y muestra «GOL DE ORO»', () => {
    const { container } = setup('host')
    const clock = container.querySelector('.fs-clock')!
    expect(clock.textContent).toBe('3:00')
    const world = initialWorld()
    world.clockMs = 65_400
    ctl.onFrame!(view({ world }))
    expect(clock.textContent).toBe('1:06')
    world.clockMs = 0
    world.golden = true
    ctl.onFrame!(view({ world }))
    expect(clock.textContent).toBe('GOL DE ORO')
  })

  it('muestra «Esperando al rival…» solo mientras el View está en espera', () => {
    const { container } = setup('host')
    const wait = container.querySelector<HTMLElement>('.fs-wait')!
    expect(wait.getAttribute('role')).toBe('status')
    expect(wait.textContent).toBe('Esperando al rival…')
    expect(wait.hidden).toBe(true)
    ctl.onFrame!(view({ waiting: true }))
    expect(wait.hidden).toBe(false)
    ctl.onFrame!(view({ waiting: false }))
    expect(wait.hidden).toBe(true)
  })

  it('muestra «Cargando el campo…» hasta que llega Phaser', async () => {
    const { container } = setup('host')
    expect(container.querySelector('.fs-stage')!.textContent).toBe('Cargando el campo…')
    await flush()
    expect(container.querySelector('.fs-stage')!.textContent).toBe('')
  })

  it('el indicador de conexión dice transporte y latencia, sin aria-live', () => {
    const { container } = setup('host')
    const net = container.querySelector<HTMLElement>('.fs-net')!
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
    const net = container.querySelector<HTMLElement>('.fs-net')!
    ctl.onFrame!(view({ rttMs: 40 }))
    expect(net.textContent).toBe('Directa · 40 ms')
    now += 100
    ctl.onFrame!(view({ rttMs: 90 }))
    expect(net.textContent).toBe('Directa · 40 ms')
    now += 400
    ctl.onFrame!(view({ rttMs: 90 }))
    expect(net.textContent).toBe('Directa · 90 ms')
  })

  it('en modo emuladores expone el transporte en data-transport de .fs-root; si no, no', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const a = setup('host')
    ctl.onFrame!(view({ transport: 'relay' }))
    expect(a.container.querySelector<HTMLElement>('.fs-root')!.dataset.transport).toBe('relay')
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    const b = setup('host')
    ctl.onFrame!(view({ transport: 'p2p' }))
    expect(b.container.querySelector<HTMLElement>('.fs-root')!.hasAttribute('data-transport')).toBe(false)
  })

  it('el pad táctil está en el DOM y sus botones tienen aria-label', () => {
    const { container } = setup('host')
    const pad = container.querySelector('.ct-touchpad')
    expect(pad).not.toBeNull()
    expect(pad!.querySelector('.ct-stick')).not.toBeNull()
    const labels = [...pad!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual(['Chutar', 'Regate', 'Robar'])
  })

  it('explica los controles de teclado y táctiles bajo el campo', () => {
    const { container } = setup('host')
    const help = container.querySelector('.fs-help')!
    expect(help.querySelector('.fs-help-keys')!.textContent).toContain('Espacio')
    expect(help.querySelector('.fs-help-keys')!.textContent).toContain('Shift')
    expect(help.querySelector('.fs-help-keys')!.textContent).toBe(
      'Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Apuntar: ratón · Regate / Robar: Shift',
    )
    expect(help.querySelector('.fs-help-touch')!.textContent).toContain('Chutar')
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

  it('tocar un botón del pad no cuenta como clic del ratón (no chuta)', () => {
    const { container, mouse } = setup('host', true)
    const dribble = container.querySelector<HTMLElement>('.ct-btn-dribble')!
    dribble.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    expect(ctl.session!.input.get('action1')).toBe(0)
    expect(ctl.session!.input.get('dribble')).toBe(1)
    const stick = container.querySelector<HTMLElement>('.ct-stick')!
    stick.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 6, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    // Un clic en el campo sí chuta.
    container.querySelector<HTMLElement>('.fs-stage')!.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, button: 0, bubbles: true }))
    expect(mouse!.get('action1')).toBe(1)
  })

  it('en el fútbol Shift del teclado regatea y roba a la vez; el botón Regate del pad solo regatea', () => {
    const { container } = setup('host', true)
    const key = (type: string, code: string) => window.dispatchEvent(new KeyboardEvent(type, { code }))
    key('keydown', 'ShiftLeft')
    expect(ctl.session!.input.get('dribble')).toBe(1)
    expect(ctl.session!.input.get('steal')).toBe(1)
    key('keyup', 'ShiftLeft')
    expect(ctl.session!.input.get('steal')).toBe(0)
    container.querySelector<HTMLElement>('.ct-btn-dribble')!.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, bubbles: true }))
    expect(ctl.session!.input.get('dribble')).toBe(1)
    expect(ctl.session!.input.get('steal')).toBe(0)
  })

  it('un toque con el dedo en el campo no cuenta como clic (no carga el chute); el ratón sí', () => {
    const { container, mouse } = setup('host', true)
    const stage = container.querySelector<HTMLElement>('.fs-stage')!
    stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 8, button: 0, pointerType: 'touch', bubbles: true }))
    expect(mouse!.get('action1')).toBe(0)
    stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, button: 0, pointerType: 'mouse', bubbles: true }))
    expect(mouse!.get('action1')).toBe(1)
  })

  describe('apuntar con el ratón', () => {
    /** Canvas simulado en (100, 50), del tamaño de la vista de la cámara simulada. */
    async function withCanvas(side: 'host' | 'guest' = 'host') {
      const s = setup(side, true)
      await flush()
      const canvas = s.container.querySelector('canvas')!
      canvas.getBoundingClientRect = () => ({ left: 100, top: 50, width: 534, height: 312, right: 634, bottom: 362, x: 100, y: 50, toJSON() {} }) as DOMRect
      return { ...s, canvas }
    }
    const move = (target: Element, type: string, x: number, y: number) =>
      target.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, bubbles: true }))

    it('sin ratón todavía, hasPointer es false', async () => {
      await withCanvas()
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
    })

    it('un pointermove de ratón sobre el campo llega como aimX/aimY en coordenadas del campo', async () => {
      const { container } = await withCanvas()
      const stage = container.querySelector('.fs-stage')!
      // Centro de la vista → centro de la cámara.
      move(stage, 'pointermove', 0, 0) // referencia
      move(stage, 'pointermove', 100 + 267, 50 + 156)
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
      expect(ctl.session!.input.get('aimX')).toBeCloseTo(400, 6)
      expect(ctl.session!.input.get('aimY')).toBeCloseTo(250, 6)
      // Esquina superior izquierda: media vista (a 0,5 px/u) antes del centro.
      move(stage, 'pointermove', 100, 50)
      expect(ctl.session!.input.get('aimX')).toBeCloseTo(400 - 534, 6)
      expect(ctl.session!.input.get('aimY')).toBeCloseTo(250 - 312, 6)
    })

    it('un pointerdown de ratón también apunta', async () => {
      const { container } = await withCanvas()
      move(container.querySelector('.fs-stage')!, 'pointerdown', 100 + 534, 50 + 312)
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
      expect(ctl.session!.input.get('aimX')).toBeCloseTo(400 + 534, 6)
      expect(ctl.session!.input.get('aimY')).toBeCloseTo(250 + 312, 6)
    })

    it('un toque con el dedo sobre el campo no activa hasPointer', async () => {
      const { container } = await withCanvas()
      const stage = container.querySelector('.fs-stage')!
      stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 150, bubbles: true }))
      stage.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 310, clientY: 150, bubbles: true }))
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
    })

    it('al salir el ratón del campo el apuntado caduca; un toque de dedo que sale no lo toca', async () => {
      const { container } = await withCanvas()
      const stage = container.querySelector('.fs-stage')!
      const pitch = container.querySelector('.fs-pitch')!
      move(stage, 'pointermove', 0, 0) // referencia
      move(stage, 'pointermove', 200, 100)
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
      pitch.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 2, pointerType: 'touch' }))
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
      pitch.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1, pointerType: 'mouse' }))
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
      // Al volver, el primer evento es otra vez solo la referencia.
      move(stage, 'pointermove', 220, 100)
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
      move(stage, 'pointermove', 240, 100)
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
    })

    it('destroy() quita el listener de pointerleave', async () => {
      const { container, game } = await withCanvas()
      const spy = vi.spyOn(container.querySelector('.fs-pitch')!, 'removeEventListener')
      game.destroy()
      expect(spy.mock.calls.map((c) => c[0])).toContain('pointerleave')
    })

    it('el resto de acciones pasan tal cual', async () => {
      const { container } = await withCanvas()
      const stage = container.querySelector('.fs-stage')!
      stage.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, button: 0, pointerType: 'mouse', clientX: 200, clientY: 100, bubbles: true }))
      expect(ctl.session!.input.get('action1')).toBe(1)
    })
    it('un ratón quieto no apunta: el primer evento y los repetidos no cuentan, y uno movido caduca', async () => {
      const { container } = await withCanvas()
      const stage = container.querySelector('.fs-stage')!
      move(stage, 'pointermove', 200, 100)
      move(stage, 'pointermove', 200, 100)
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
      move(stage, 'pointermove', 240, 100)
      expect(ctl.session!.input.hasPointer?.()).toBe(true)
      now += 1501
      expect(ctl.session!.input.hasPointer?.()).toBe(false)
    })
  })

  it('la raíz es un grupo con nombre para el lector de pantalla', () => {
    const { container } = setup('host')
    const root = container.querySelector('.fs-root')!
    expect(root.getAttribute('role')).toBe('group')
    expect(root.getAttribute('aria-label')).toBe('Partido de fútbol sala')
  })

  it('en modo emuladores, destroy() borra window.__fsView', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const { game } = setup('host')
    ctl.onFrame!(view())
    expect((window as unknown as { __fsView?: FsView }).__fsView).toBeDefined()
    game.destroy()
    expect('__fsView' in window).toBe(false)
  })

  it('crea el campo en .fs-stage y le pasa cada frame cuando ya está cargado', async () => {
    const { container } = setup('guest')
    await flush()
    expect(createPitchRenderer).toHaveBeenCalledTimes(1)
    expect(createPitchRenderer.mock.calls[0]![1]).toBe(container.querySelector('.fs-stage'))
    expect(createPitchRenderer.mock.calls[0]![2]).toBe('guest')
    // Los avatares de la sesión (los de la sesión local son null: el dibujo pone uno por defecto).
    expect(createPitchRenderer.mock.calls[0]![4]).toEqual({ mine: null, rival: null })
    const v = view({ mySide: 'guest' })
    ctl.onFrame!(v)
    expect(renderer.draw).toHaveBeenCalledWith(v)
  })

  it('marca listo el controlador solo cuando el campo está dibujado', async () => {
    const { game } = setup('host')
    await flush()
    expect(ctl.ready).not.toHaveBeenCalled()
    pitchReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
    game.destroy()
    pitchReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
  })

  it('preload() carga Phaser por adelantado', async () => {
    await expect(futsalModule.preload!()).resolves.toHaveProperty('Scale')
  })

  it('destroy() dos veces no falla, quita el DOM y para controlador, pad y Phaser', async () => {
    const { container, game } = setup('host')
    await flush()
    game.destroy()
    expect(() => game.destroy()).not.toThrow()
    expect(container.querySelector('.fs-root')).toBeNull()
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
    expect(createPitchRenderer).not.toHaveBeenCalled()
    expect(ctl.stop).toHaveBeenCalledTimes(1)
  })
})

describe('pantalla completa', () => {
  it('el juego pide pantalla completa y el rótulo de ayuda desaparece a los 5 s', () => {
    expect(futsalModule.immersive).toBe(true)
    vi.useFakeTimers()
    const { container, game } = setup('host')
    const help = container.querySelector<HTMLElement>('.fs-help')!
    vi.advanceTimersByTime(4999)
    expect(help.hidden).toBe(false)
    vi.advanceTimersByTime(1)
    expect(help.hidden).toBe(true)
    game.destroy()
    vi.useRealTimers()
  })
})

describe('entrenamiento', () => {
  it('monta el mismo campo y mandos sin canal ni controlador de red, y se destruye', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const game = futsalModule.practice!(container, {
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
    const help = () => container.querySelector('.fs-help')!.textContent
    const game = futsalModule.practice!(container, {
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
    const pair = createLocalSession(futsalModule, { sync: true, hostName: 'Ana', guestName: 'Beto' })
    const match = futsalModule.mount(container, pair.host)
    expect(robar()!.getAttribute('aria-label')).toBe('Robar')
    expect(help()).toContain('Robar')
    match.destroy()
  })
})
