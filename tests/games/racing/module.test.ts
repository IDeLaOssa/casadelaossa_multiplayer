import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchSession } from '../../../src/core/contracts'
import { newCar } from '../../../src/games/racing/car'
import type { RcView } from '../../../src/games/racing/controller'
import { createLocalSession } from '../../../src/games/local-session'
import { newProgress } from '../../../src/games/racing/race'
import { CIRCUIT_IDS, TRACKS, resolveCircuit } from '../../../src/games/racing/tracks'

// Phaser no se carga en jsdom: la capa de dibujo y la librería van mockeadas.
const renderer = { draw: vi.fn(), destroy: vi.fn() }
let rendererReady: (() => void) | null = null
const createRaceRenderer = vi.fn((_p: unknown, parent: HTMLElement, _track: unknown, onReady: () => void, _av?: unknown) => {
  parent.append(document.createElement('canvas'))
  rendererReady = onReady
  return renderer
})
vi.mock('phaser', () => ({ Scale: {} }))
vi.mock('../../../src/games/racing/render', () => ({ createRaceRenderer }))

type Opts = { laps?: number; autoThrottle?: () => boolean }
const ctl = {
  stop: vi.fn(),
  ready: vi.fn(),
  session: null as null | MatchSession,
  circuit: null as null | string,
  opts: null as null | Opts,
  onFrame: null as null | ((v: RcView) => void),
}
vi.mock('../../../src/games/racing/controller', () => ({
  startRacing: (s: MatchSession, circuit: string, onFrame: (v: RcView) => void, _clock?: unknown, opts?: Opts) => {
    ctl.session = s
    ctl.circuit = circuit
    ctl.onFrame = onFrame
    ctl.opts = opts ?? null
    return { stop: ctl.stop, ready: ctl.ready }
  },
}))

const { racingModule } = await import('../../../src/games/racing')
const { getGame } = await import('../../../src/games/registry')

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(side: 'host' | 'guest', options?: Record<string, string>) {
  const pair = createLocalSession(racingModule, { sync: true, hostName: 'Ana', guestName: 'Beto', options })
  const container = document.createElement('div')
  document.body.append(container)
  const game = racingModule.mount(container, pair[side])
  return { container, game, session: pair[side] }
}

const track = TRACKS.indianapolis
function view(over: Partial<RcView> = {}): RcView {
  const a = newCar(track, 0)
  const b = newCar(track, 1)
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

let now = 0
beforeEach(() => {
  vi.clearAllMocks()
  ctl.session = ctl.onFrame = ctl.circuit = ctl.opts = null
  rendererReady = null
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const q = <T extends HTMLElement = HTMLElement>(c: HTMLElement, sel: string) => c.querySelector<T>(sel)!

describe('módulo de las carreras', () => {
  it('está registrado como «Carreras» en tiempo real con la opción circuit', () => {
    expect(getGame('racing')).toBe(racingModule)
    expect(racingModule).toMatchObject({ id: 'racing', name: 'Carreras', mode: 'realtime' })
    expect(racingModule.options?.map((o) => o.key)).toEqual(['circuit'])
    // La pantalla de partida usa este comprobador para ofrecer confirmar un resultado «m:ss.d-DNF».
    expect(racingModule.checkScore?.('1:23.4-DNF', 'host')).toBe(true)
    expect(racingModule.checkScore?.('1:23.4-DNF', 'guest')).toBe(false)
  })

  it('resolveOptions concreta «Al azar» con el matchId y deja igual un circuito concreto', () => {
    const r = racingModule.resolveOptions!({ circuit: 'random' }, 'm1')
    expect(CIRCUIT_IDS).toContain(r.circuit)
    expect(r.circuit).toBe(resolveCircuit('random', 'm1'))
    expect(racingModule.resolveOptions!({ circuit: 'monaco' }, 'm1').circuit).toBe('monaco')
  })

  it('el montaje resuelve él mismo el circuito (las opciones de la sesión no vienen resueltas)', () => {
    const { session } = setup('host', { circuit: 'random' })
    expect(ctl.circuit).toBe(resolveCircuit('random', session.matchId))
    setup('guest', { circuit: 'rovaniemi' })
    expect(ctl.circuit).toBe('rovaniemi')
  })

  it('el acelerado automático lo activa el pad táctil (autoThrottle)', () => {
    const { container } = setup('host')
    expect(ctl.opts?.autoThrottle?.()).toBe(false)
    const b = container.querySelector<HTMLButtonElement>('button[aria-label="Frenar"]')!
    b.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, bubbles: true }))
    expect(ctl.opts?.autoThrottle?.()).toBe(true)
  })

  it('al montar: nombres, «Vuelta 1/3», «0:00.0», texto de controles y minimapa', () => {
    const { container } = setup('host')
    const hud = q(container, '.rc-hud')
    expect(hud.textContent).toContain('Ana')
    expect(hud.textContent).toContain('Beto')
    expect(q(container, '.rc-lap').textContent).toBe('Vuelta 1/3')
    expect(q(container, '.rc-time').textContent).toBe('0:00.0')
    expect(q(container, '.rc-help').textContent).toContain('Derrapar: Espacio (freno de mano)')
    expect(q(container, '.rc-help').textContent).toContain('Acelera solo')
    expect(q(container, '.rc-minimap canvas')).not.toBeNull()
  })

  it('el HUD sigue la vista: vuelta, tiempo, posición y diferencia con signo', () => {
    const { container } = setup('host')
    const v = view({ raceMs: 83_456, order: ['guest', 'host'], gapMs: 1400 })
    v.me.progress = { ...v.me.progress, lap: 1 }
    ctl.onFrame!(v)
    expect(q(container, '.rc-lap').textContent).toBe('Vuelta 2/3')
    expect(q(container, '.rc-time').textContent).toBe('1:23.4')
    expect(q(container, '.rc-pos').textContent).toBe('2.º')
    expect(q(container, '.rc-gap').textContent).toBe('+1,4 s')
    ctl.onFrame!(view({ order: ['host', 'guest'], gapMs: -800 }))
    expect(q(container, '.rc-pos').textContent).toBe('1.º')
    expect(q(container, '.rc-gap').textContent).toBe('−0,8 s')
  })

  it('el HUD muestra mejor y última vuelta («—» hasta la primera)', () => {
    const { container } = setup('host')
    ctl.onFrame!(view())
    expect(q(container, '.rc-best').textContent).toBe('Mejor — · Última —')
    const v = view({ phase: 'finished' })
    const L = v.track.length
    const at = (ms0: number, ms1: number) => (k: number) => ms0 + ((k * 50) / L) * (ms1 - ms0)
    // Dos vueltas de 31,2 s y 32,0 s con salida a 1 s.
    const tr: number[] = []
    for (let k = 0; k * 50 <= 2 * L + 50; k++) {
      const d = k * 50
      tr.push(d <= L ? at(1000, 32_200)(k) : 32_200 + ((d - L) / L) * 32_000)
    }
    v.me.progress = { ...v.me.progress, lap: 2, trace: tr }
    ctl.onFrame!(v)
    expect(q(container, '.rc-best').textContent).toMatch(/^Mejor 0:3[01]\.\d · Última 0:3[12]\.\d$/)
  })

  it('la vuelta no pasa de la última al terminar', () => {
    const { container } = setup('host')
    const v = view({ phase: 'finished' })
    v.me.progress = { ...v.me.progress, lap: 3, finishMs: 90_000 }
    ctl.onFrame!(v)
    expect(q(container, '.rc-lap').textContent).toBe('Vuelta 3/3')
  })

  it('la cuenta atrás se ve en countdown («3», «2», «1») y «¡YA!» justo al salir', () => {
    const { container } = setup('host')
    const cd = q(container, '.rc-countdown')
    expect(cd.hidden).toBe(true)
    ctl.onFrame!(view({ phase: 'countdown', countdownMs: 2500 }))
    expect(cd.hidden).toBe(false)
    expect(cd.textContent).toBe('3')
    ctl.onFrame!(view({ phase: 'countdown', countdownMs: 400 }))
    expect(cd.textContent).toBe('1')
    ctl.onFrame!(view({ phase: 'racing', raceMs: 300 }))
    expect(cd.hidden).toBe(false)
    expect(cd.textContent).toBe('¡YA!')
    ctl.onFrame!(view({ phase: 'racing', raceMs: 5000 }))
    expect(cd.hidden).toBe(true)
  })

  it('«Esperando al rival…» solo en waiting', () => {
    const { container } = setup('host')
    const wait = q(container, '.rc-wait')
    expect(wait.getAttribute('role')).toBe('status')
    ctl.onFrame!(view({ phase: 'waiting' }))
    expect(wait.hidden).toBe(false)
    expect(wait.textContent).toBe('Esperando al rival…')
    ctl.onFrame!(view({ phase: 'racing' }))
    expect(wait.hidden).toBe(true)
  })

  it('aviso «Esperando al rival…» no bloqueante mientras el rival calla en plena carrera', () => {
    const { container } = setup('host')
    const wait = q(container, '.rc-wait')
    ctl.onFrame!(view({ phase: 'racing', rivalSilent: true }))
    expect(wait.hidden).toBe(false)
    expect(wait.textContent).toBe('Esperando al rival…')
    expect(wait.classList.contains('rc-wait-race')).toBe(true)
    ctl.onFrame!(view({ phase: 'racing', rivalSilent: false }))
    expect(wait.hidden).toBe(true)
  })

  it('al terminar yo: mi tiempo y que se espera al rival; al acabar: el resultado con los dos tiempos', () => {
    const { container } = setup('host')
    const res = q(container, '.rc-result')
    expect(res.hidden).toBe(true)
    const v = view({ phase: 'finished', raceMs: 90_000, finishTimes: { host: 90_000, guest: null } })
    ctl.onFrame!(v)
    expect(res.hidden).toBe(false)
    expect(res.textContent).toContain('1:30.0')
    expect(res.textContent).toContain('Beto')
    ctl.onFrame!(view({ phase: 'over', result: { winner: 'host', done: true }, finishTimes: { host: 90_000, guest: 91_500 } }))
    expect(res.textContent).toContain('¡Has ganado!')
    expect(res.textContent).toContain('1:31.5')
    ctl.onFrame!(view({ phase: 'over', result: { winner: 'guest', done: true }, finishTimes: { host: null, guest: 91_500 } }))
    expect(res.textContent).toContain('Has perdido')
    expect(res.textContent).toContain('Sin terminar')
    ctl.onFrame!(view({ phase: 'over', result: { winner: 'draw', done: true }, finishTimes: { host: 1, guest: 1 } }))
    expect(res.textContent).toContain('Empate')
  })

  it('el resultado no se rehace en cada fotograma (aunque cambie raceMs)', () => {
    const { container } = setup('host')
    const res = q(container, '.rc-result')
    const over = { phase: 'over' as const, result: { winner: 'guest', done: true }, finishTimes: { host: null, guest: 91_500 } }
    ctl.onFrame!(view({ ...over, raceMs: 100_000 }))
    const first = res.firstElementChild
    ctl.onFrame!(view({ ...over, raceMs: 100_016 }))
    expect(res.firstElementChild).toBe(first)
  })

  it('el indicador de conexión dice transporte y latencia', () => {
    const { container } = setup('host')
    ctl.onFrame!(view({ transport: 'relay', rttMs: 280 }))
    const net = q(container, '.rc-net')
    expect(net.textContent).toBe('Relé · 280 ms')
    expect(net.dataset.level).toBe('bad')
  })

  it('en modo emuladores expone data-transport y window.__rcView; si no, no', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    const a = setup('host')
    const v = view({ transport: 'relay' })
    ctl.onFrame!(v)
    expect(q(a.container, '.rc-root').dataset.transport).toBe('relay')
    expect((window as unknown as { __rcView?: RcView }).__rcView).toBe(v)
    a.game.destroy()
    expect((window as unknown as { __rcView?: RcView }).__rcView).toBeUndefined()
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    const b = setup('host')
    ctl.onFrame!(view())
    expect(q(b.container, '.rc-root').hasAttribute('data-transport')).toBe(false)
  })

  it('carga el dibujo con el circuito y los avatares, lo pinta y marca listo cuando está dibujado', async () => {
    const { container } = setup('host', { circuit: 'monaco' })
    expect(q(container, '.rc-stage').textContent).toBe('Cargando el circuito…')
    await flush()
    expect(createRaceRenderer).toHaveBeenCalledTimes(1)
    expect(createRaceRenderer.mock.calls[0]![2]).toBe(TRACKS.monaco)
    expect(createRaceRenderer.mock.calls[0]![4]).toEqual({ mine: null, rival: null })
    expect(ctl.ready).not.toHaveBeenCalled()
    rendererReady!()
    expect(ctl.ready).toHaveBeenCalledTimes(1)
    const v = view()
    ctl.onFrame!(v)
    expect(renderer.draw).toHaveBeenCalledWith(v)
  })

  it('preload() carga Phaser', async () => {
    await expect(racingModule.preload!()).resolves.toHaveProperty('Scale')
  })

  it('destroy() dos veces no falla, quita el DOM y para controlador, pad y Phaser', async () => {
    const { container, game } = setup('host')
    await flush()
    game.destroy()
    expect(() => game.destroy()).not.toThrow()
    expect(container.querySelector('.rc-root')).toBeNull()
    expect(ctl.stop).toHaveBeenCalledTimes(1)
    expect(renderer.destroy).toHaveBeenCalledTimes(1)
    ctl.onFrame!(view())
    expect(renderer.draw).not.toHaveBeenCalled()
  })

  it('destroy() antes de que termine la carga no crea el dibujo', async () => {
    const { game } = setup('host')
    game.destroy()
    await flush()
    expect(createRaceRenderer).not.toHaveBeenCalled()
  })
})

describe('fantasma y récord en el HUD', () => {
  beforeEach(() => localStorage.clear())

  it('al cerrar vuelta enseña la diferencia; si es récord, «¡Mejor vuelta!»; después vuelve «Mejor · Última»', () => {
    const { container } = setup('host')
    const best = q(container, '.rc-best')
    ctl.onFrame!(view({ lapNews: { id: 1, ms: 30_000, diffMs: null, record: false } }))
    expect(best.textContent).toBe('Mejor — · Última —')
    ctl.onFrame!(view({ lapNews: { id: 2, ms: 31_200, diffMs: 1200, record: false } }))
    expect(best.textContent).toBe('Vuelta +1,2 s')
    expect(best.dataset.news).toBe('slow')
    now += 5000
    ctl.onFrame!(view({ lapNews: { id: 2, ms: 31_200, diffMs: 1200, record: false } }))
    expect(best.textContent).toBe('Mejor — · Última —')
    expect(best.dataset.news).toBeUndefined()
    ctl.onFrame!(view({ lapNews: { id: 3, ms: 29_200, diffMs: -800, record: true } }))
    expect(best.textContent).toBe('¡Mejor vuelta! −0,8 s')
    expect(best.dataset.news).toBe('record')
  })

  it('el botón del fantasma lo apaga, se recuerda y el dibujo deja de recibirlo', async () => {
    const { container } = setup('host')
    await flush()
    rendererReady!()
    const ghost = { x: 1, y: 2, angle: 0 }
    const btn = q<HTMLButtonElement>(container, '.rc-ghost-btn')
    expect(btn.textContent).toBe('Fantasma: sí')
    ctl.onFrame!(view({ ghost }))
    expect(renderer.draw.mock.lastCall![0].ghost).toEqual(ghost)
    btn.click()
    expect(btn.textContent).toBe('Fantasma: no')
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    ctl.onFrame!(view({ ghost }))
    expect(renderer.draw.mock.lastCall![0].ghost).toBeNull()
    document.body.replaceChildren()
    const again = setup('host').container
    expect(q(again, '.rc-ghost-btn').textContent).toBe('Fantasma: no')
  })
})

describe('entrenamiento', () => {
  it('monta el mismo campo y mandos sin canal ni controlador de red, y se destruye', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const game = racingModule.practice!(container, {
      me: { uid: 'a', name: 'Ana', avatar: null, elo: 1200 },
      input: { get: () => 0, destroy: vi.fn() },
      options: { circuit: 'monaco' },
      exit: vi.fn(),
    })
    await flush()
    await new Promise((r) => setTimeout(r, 60))
    expect(container.querySelector('canvas')).not.toBeNull()
    expect(container.textContent).toContain('Entrenamiento')
    expect(container.textContent).not.toContain('1.º')
    expect(container.textContent).toContain('Sin récord')
    expect(container.querySelector<HTMLElement>('.rc-wait')!.hidden).toBe(true)
    game.destroy()
    expect(container.children.length).toBe(0)
  })
})
