// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInputReader } from '../../../src/games/racing/input'
import { tiltAngle, type SteerMode } from '../../../src/games/racing/steering'
import { newTiltCalib, screenGravity, createRacePad, type SensorSource } from '../../../src/games/racing/touch'

function ptr(type: string, id = 1, x = 0, y = 0): PointerEvent {
  return new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true })
}

/** Sensor falso: `emit` entrega una muestra (gx, gy) a quien esté suscrito. */
function fakeSensors(grant = true) {
  let cb: ((gx: number, gy: number) => void) | null = null
  const f = {
    subs: 0,
    unsubs: 0,
    request: vi.fn(async () => grant),
    subscribe(c: (gx: number, gy: number) => void) {
      f.subs++
      cb = c
      return () => { f.unsubs++; cb = null }
    },
    emit: (gx: number, gy: number) => cb?.(gx, gy),
    listening: () => cb !== null,
  }
  return f satisfies SensorSource & Record<string, unknown>
}

/** Gravedad a `deg` grados a la derecha de la vertical. */
const tilted = (deg: number): [number, number] => [Math.sin((deg * Math.PI) / 180) * 9.8, Math.cos((deg * Math.PI) / 180) * 9.8]

let pads: { destroy(): void }[] = []
function mk(mode: SteerMode = 'arrows', sensors?: SensorSource) {
  const pad = createRacePad({ mode, sensors })
  pads.push(pad)
  document.body.appendChild(pad.el)
  const btn = (label: string) =>
    [...pad.el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label)!
  return { pad, btn }
}
beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  pads.forEach((p) => p.destroy())
  pads = []
  document.body.innerHTML = ''
})

describe('pad táctil de las carreras', () => {
  it('tiene ◀ ▶ a la izquierda y «Frenar» y «Derrapar» a la derecha, con nombre accesible', () => {
    const { pad } = mk()
    const left = pad.el.querySelector('.rc-pad-steer')!
    const right = pad.el.querySelector('.rc-pad-pedals')!
    expect([...left.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['◀', '▶'])
    expect([...left.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Girar a la izquierda',
      'Girar a la derecha',
    ])
    expect([...right.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Frenar', 'Derrapar'])
  })

  it('pulsar ◀ da moveX −1, ▶ da +1 y los dos a la vez 0; soltar vuelve a 0', () => {
    const { pad, btn } = mk()
    btn('Girar a la izquierda').dispatchEvent(ptr('pointerdown', 1))
    expect(pad.get('moveX')).toBe(-1)
    btn('Girar a la derecha').dispatchEvent(ptr('pointerdown', 2))
    expect(pad.get('moveX')).toBe(0)
    btn('Girar a la izquierda').dispatchEvent(ptr('pointerup', 1))
    expect(pad.get('moveX')).toBe(1)
    btn('Girar a la derecha').dispatchEvent(ptr('pointercancel', 2))
    expect(pad.get('moveX')).toBe(0)
  })

  it('«Frenar» da moveY +1 y «Derrapar» action1 1', () => {
    const { pad, btn } = mk()
    expect(pad.get('moveY')).toBe(0)
    expect(pad.get('action1')).toBe(0)
    btn('Frenar').dispatchEvent(ptr('pointerdown', 3))
    btn('Derrapar').dispatchEvent(ptr('pointerdown', 4))
    expect(pad.get('moveY')).toBe(1)
    expect(pad.get('action1')).toBe(1)
    btn('Frenar').dispatchEvent(ptr('pointerup', 3))
    btn('Derrapar').dispatchEvent(ptr('pointerup', 4))
    expect(pad.get('moveY')).toBe(0)
    expect(pad.get('action1')).toBe(0)
  })

  it('soltar con otro dedo no suelta el botón', () => {
    const { pad, btn } = mk()
    btn('Frenar').dispatchEvent(ptr('pointerdown', 5))
    btn('Frenar').dispatchEvent(ptr('pointerup', 6))
    expect(pad.get('moveY')).toBe(1)
  })

  it('active() es falso hasta el primer toque y luego sigue verdadero', () => {
    const { pad, btn } = mk()
    expect(pad.active()).toBe(false)
    btn('Girar a la derecha').dispatchEvent(ptr('pointerdown', 7))
    btn('Girar a la derecha').dispatchEvent(ptr('pointerup', 7))
    expect(pad.active()).toBe(true)
  })

  it('con el pad en uso y sin frenar, el lector acelera solo (throttle +1); frenando, −1', () => {
    const { pad, btn } = mk()
    const read = createInputReader(pad, () => pad.active())
    expect(read().throttle).toBe(0)
    btn('Derrapar').dispatchEvent(ptr('pointerdown', 8))
    btn('Derrapar').dispatchEvent(ptr('pointerup', 8))
    expect(read().throttle).toBe(1)
    btn('Frenar').dispatchEvent(ptr('pointerdown', 9))
    expect(read().throttle).toBe(-1)
  })

  it('un toque en el pad no llega como clic al contenedor', () => {
    const { btn } = mk()
    let seen = 0
    document.body.addEventListener('pointerdown', () => seen++)
    btn('Frenar').dispatchEvent(ptr('pointerdown', 10))
    expect(seen).toBe(0)
  })

  it('destroy() suelta todo y quita el pad del DOM', () => {
    const { pad, btn } = mk()
    btn('Frenar').dispatchEvent(ptr('pointerdown', 11))
    pad.destroy()
    expect(pad.get('moveY')).toBe(0)
    expect(pad.el.isConnected).toBe(false)
  })
})

/** Volante de 100×100 en (0,0): centro (50, 50). */
function mkWheel(sensors?: SensorSource) {
  const r = mk('wheel', sensors)
  const wheel = r.pad.el.querySelector<HTMLElement>('.rc-wheel')!
  wheel.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} }) as DOMRect
  return { ...r, wheel }
}
const reduceMotion = (on: boolean) =>
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), media: q }))

describe('volante en pantalla', () => {
  it('es el modo por defecto, con el volante y sin ◀ ▶', () => {
    const pad = createRacePad({ sensors: fakeSensors() })
    pads.push(pad)
    expect(pad.mode()).toBe('wheel')
    expect(pad.el.querySelector('.rc-wheel')).not.toBeNull()
    expect(pad.el.querySelector('.rc-btn-left')).toBeNull()
  })

  it('un cuarto de vuelta en sentido horario da moveX ≈ 1; media vuelta anti-horaria, −1 (tope ±90°)', () => {
    const { pad, wheel } = mkWheel()
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0)) // arriba
    wheel.dispatchEvent(ptr('pointermove', 1, 100, 50)) // a la derecha: +90°
    expect(pad.get('moveX')).toBeCloseTo(1, 5)
    wheel.dispatchEvent(ptr('pointermove', 1, 85.36, 14.64)) // +45°
    expect(pad.get('moveX')).toBeCloseTo(0.5, 1)
    wheel.dispatchEvent(ptr('pointermove', 1, 0, 50)) // −90°
    expect(pad.get('moveX')).toBeCloseTo(-1, 5)
    wheel.dispatchEvent(ptr('pointermove', 1, 50, 100)) // 180°: tope
    expect(pad.get('moveX')).toBeLessThanOrEqual(1)
  })

  it('con prefers-reduced-motion, soltar vuelve a 0 de inmediato; cancelar también', () => {
    reduceMotion(true)
    const { pad, wheel } = mkWheel()
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0))
    wheel.dispatchEvent(ptr('pointermove', 1, 100, 50))
    wheel.dispatchEvent(ptr('pointerup', 1))
    expect(pad.get('moveX')).toBe(0)
    wheel.dispatchEvent(ptr('pointerdown', 2, 50, 0))
    wheel.dispatchEvent(ptr('pointermove', 2, 100, 50))
    expect(pad.get('moveX')).toBeCloseTo(1, 5)
    wheel.dispatchEvent(ptr('pointercancel', 2))
    expect(pad.get('moveX')).toBe(0)
  })

  it('sin reduced-motion, soltar vuelve al centro en unos 150 ms', () => {
    vi.useFakeTimers()
    reduceMotion(false)
    const { pad, wheel } = mkWheel()
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0))
    wheel.dispatchEvent(ptr('pointermove', 1, 100, 50))
    wheel.dispatchEvent(ptr('pointerup', 1))
    expect(pad.get('moveX')).toBeCloseTo(1, 5)
    vi.advanceTimersByTime(75)
    const mid = pad.get('moveX')
    expect(mid).toBeGreaterThan(0.3)
    expect(mid).toBeLessThan(0.7)
    vi.advanceTimersByTime(100)
    expect(pad.get('moveX')).toBe(0)
  })

  it('perder la captura del puntero también suelta el volante', () => {
    reduceMotion(true)
    const { pad, wheel } = mkWheel()
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0))
    wheel.dispatchEvent(ptr('pointermove', 1, 100, 50))
    wheel.dispatchEvent(ptr('lostpointercapture', 1))
    expect(pad.get('moveX')).toBe(0)
  })

  it('un segundo dedo no lo toma ni lo suelta; al soltar el primero vuelve a 0 (Review Focus 1)', () => {
    reduceMotion(true)
    const { pad, wheel } = mkWheel()
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0))
    wheel.dispatchEvent(ptr('pointermove', 1, 100, 50))
    wheel.dispatchEvent(ptr('pointerdown', 2, 50, 100))
    wheel.dispatchEvent(ptr('pointermove', 2, 0, 50))
    expect(pad.get('moveX')).toBeCloseTo(1, 5)
    wheel.dispatchEvent(ptr('pointerup', 2))
    expect(pad.get('moveX')).toBeCloseTo(1, 5)
    wheel.dispatchEvent(ptr('pointerup', 1))
    expect(pad.get('moveX')).toBe(0)
  })

  it('active() pasa a verdadero al tocar el volante', () => {
    const { pad, wheel } = mkWheel()
    expect(pad.active()).toBe(false)
    wheel.dispatchEvent(ptr('pointerdown', 1, 50, 0))
    expect(pad.active()).toBe(true)
  })

  it('«Frenar» y «Derrapar» funcionan igual en los tres modos', async () => {
    for (const m of ['wheel', 'tilt', 'arrows'] as const) {
      const { pad, btn } = mk(m, fakeSensors())
      btn('Frenar').dispatchEvent(ptr('pointerdown', 3))
      btn('Derrapar').dispatchEvent(ptr('pointerdown', 4))
      expect(pad.get('moveY')).toBe(1)
      expect(pad.get('action1')).toBe(1)
    }
  })
})

describe('inclinar el móvil', () => {
  /** Entrega muestras cada 16 ms durante `ms`. */
  const feed = (s: ReturnType<typeof fakeSensors>, deg: number, ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      s.emit(...tilted(deg))
      vi.advanceTimersByTime(16)
    }
  }

  beforeEach(() => vi.useFakeTimers())

  it('a 35° a la derecha, moveX tiende a 1; a la izquierda, a −1; en la zona muerta, 0', () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    feed(s, 35, 600)
    expect(pad.get('moveX')).toBeGreaterThan(0.95)
    feed(s, -35, 800)
    expect(pad.get('moveX')).toBeLessThan(-0.95)
    feed(s, 2, 800)
    expect(pad.get('moveX')).toBe(0)
  })

  it('el paso bajo suaviza: tras un escalón, el primer frame no llega a 1', () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    feed(s, 35, 48)
    const early = pad.get('moveX')
    expect(early).toBeGreaterThan(0)
    expect(early).toBeLessThan(1)
  })

  it('con la pestaña oculta moveX = 0 y, al volver, retoma (Review Focus 2)', () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    feed(s, 35, 600)
    expect(pad.get('moveX')).toBeGreaterThan(0.9)
    let hidden = true
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    document.dispatchEvent(new Event('visibilitychange'))
    s.emit(...tilted(35))
    expect(pad.get('moveX')).toBe(0)
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    feed(s, 35, 600)
    expect(pad.get('moveX')).toBeGreaterThan(0.9)
  })

  it('sin muestras durante 500 ms moveX = 0 (Review Focus 2)', () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    feed(s, 35, 600)
    expect(pad.get('moveX')).toBeGreaterThan(0.9)
    vi.advanceTimersByTime(470)
    expect(pad.get('moveX')).toBeGreaterThan(0.9)
    vi.advanceTimersByTime(30)
    expect(pad.get('moveX')).toBe(0)
  })

  it('active() pasa a verdadero con la primera muestra del sensor', () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    expect(pad.active()).toBe(false)
    s.emit(...tilted(0))
    expect(pad.active()).toBe(true)
  })

  it('setMode(\'tilt\') con permiso concedido deja el modo en inclinar y lo guarda', async () => {
    const s = fakeSensors(true)
    const { pad } = mk('wheel', s)
    expect(await pad.setMode('tilt')).toBe('tilt')
    expect(pad.mode()).toBe('tilt')
    expect(localStorage.getItem('rc-steer')).toBe('tilt')
    expect(s.listening()).toBe(true)
    expect(pad.el.querySelector('.rc-tilt')).not.toBeNull()
  })

  it('setMode(\'tilt\') sin permiso resuelve a «wheel», lo guarda y avisa', async () => {
    const s = fakeSensors(false)
    const { pad } = mk('arrows', s)
    expect(await pad.setMode('tilt')).toBe('wheel')
    expect(pad.mode()).toBe('wheel')
    expect(localStorage.getItem('rc-steer')).toBe('wheel')
    const note = pad.el.querySelector<HTMLElement>('.rc-pad-notice')!
    expect(note.hidden).toBe(false)
    expect(note.textContent).toBe('Sin permiso de movimiento: uso el volante en pantalla')
    expect(s.listening()).toBe(false)
    expect(pad.el.querySelector('.rc-wheel')).not.toBeNull()
  })

  it('al salir de inclinar se deja de escuchar el sensor', async () => {
    const s = fakeSensors()
    const { pad } = mk('tilt', s)
    expect(s.listening()).toBe(true)
    await pad.setMode('arrows')
    expect(s.unsubs).toBe(1)
  })

  it('destroy() quita los listeners del sensor y de visibilitychange', () => {
    const s = fakeSensors()
    const rm = vi.spyOn(document, 'removeEventListener')
    const { pad } = mk('tilt', s)
    pad.destroy()
    expect(s.unsubs).toBe(1)
    expect(rm.mock.calls.some(([t]) => t === 'visibilitychange')).toBe(true)
  })
})

describe('selector de modo', () => {
  it('muestra el modo actual y, al pulsarlo, las cuatro opciones', () => {
    const { pad } = mk('wheel', fakeSensors())
    const open = pad.el.querySelector<HTMLButtonElement>('.rc-mode-btn')!
    expect(open.textContent).toContain('Volante')
    open.click()
    expect([...pad.el.querySelectorAll('.rc-mode-opt')].map((b) => b.textContent)).toEqual(['Joystick', 'Volante', 'Inclinar', 'Flechas'])
  })

  it('elegir Flechas guarda el modo y cambia el volante por ◀ ▶', async () => {
    const { pad } = mk('wheel', fakeSensors())
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-btn')!.click()
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-arrows')!.click()
    await vi.waitFor(() => expect(pad.mode()).toBe('arrows'))
    expect(localStorage.getItem('rc-steer')).toBe('arrows')
    expect(pad.el.querySelector('.rc-wheel')).toBeNull()
    expect([...pad.el.querySelectorAll('.rc-pad-steer button')].map((b) => b.textContent)).toEqual(['◀', '▶'])
  })

  it('elegir Inclinar muestra el indicador de giro; Volante, el volante', async () => {
    const { pad } = mk('arrows', fakeSensors())
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-btn')!.click()
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-tilt')!.click()
    await vi.waitFor(() => expect(pad.mode()).toBe('tilt'))
    expect(pad.el.querySelector('.rc-tilt')).not.toBeNull()
    expect(pad.el.querySelector('.rc-btn-left')).toBeNull()
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-btn')!.click()
    pad.el.querySelector<HTMLButtonElement>('.rc-mode-wheel')!.click()
    await vi.waitFor(() => expect(pad.mode()).toBe('wheel'))
    expect(pad.el.querySelector('.rc-wheel')).not.toBeNull()
    expect(pad.el.querySelector('.rc-tilt')).toBeNull()
  })

  it('cambiar de modo suelta ◀ ▶ que estuvieran pulsados', async () => {
    const { pad, btn } = mk('arrows', fakeSensors())
    btn('Girar a la derecha').dispatchEvent(ptr('pointerdown', 1))
    await pad.setMode('wheel')
    expect(pad.get('moveX')).toBe(0)
  })
})

describe('permiso del sensor: gesto y cierre', () => {
  it('con «tilt» guardado, el permiso se pide al levantar el dedo (no al pulsar)', async () => {
    const s = fakeSensors(true)
    const { pad, btn } = mk('tilt', s)
    btn('Frenar').dispatchEvent(ptr('pointerdown', 1))
    expect(s.request).not.toHaveBeenCalled()
    btn('Frenar').dispatchEvent(ptr('pointerup', 1))
    expect(s.request).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(pad.mode()).toBe('tilt'))
  })

  it('si ese permiso implícito se deniega: volante en esta sesión, pero no se pisa «tilt» guardado', async () => {
    localStorage.setItem('rc-steer', 'tilt')
    const s = fakeSensors(false)
    const { pad, btn } = mk('tilt', s)
    btn('Frenar').dispatchEvent(ptr('pointerdown', 1))
    btn('Frenar').dispatchEvent(ptr('pointerup', 1))
    await vi.waitFor(() => expect(pad.mode()).toBe('wheel'))
    expect(localStorage.getItem('rc-steer')).toBe('tilt')
    expect(pad.el.querySelector<HTMLElement>('.rc-pad-notice')!.hidden).toBe(false)
  })

  it('si el permiso se resuelve tras destroy(), no se vuelve a suscribir el sensor', async () => {
    let resolve!: (v: boolean) => void
    const s = fakeSensors()
    s.request = vi.fn(() => new Promise<boolean>((r) => { resolve = r }))
    const { pad } = mk('wheel', s)
    const p = pad.setMode('tilt')
    pad.destroy()
    resolve(true)
    await p
    expect(s.subs).toBe(0)
    expect(s.listening()).toBe(false)
    expect(localStorage.getItem('rc-steer')).toBeNull()
  })
})

describe('screenGravity: inclinación en apaisado, bajo las dos convenciones', () => {
  const rad = (d: number) => (d * Math.PI) / 180
  // Del vector de pantalla al del dispositivo bajo la convención c (±1), para cualquier ángulo apaisado.
  const device = (sx: number, sy: number, c: number): [number, number] => [c * sy * 9.8, -c * sx * 9.8]
  for (const angle of [90, 270]) {
    for (const c of [1, -1]) {
      it(`ángulo ${angle}, convención ${c}: reposo ≈ 0° y top a la derecha > 0`, () => {
        const calib = newTiltCalib()
        const [rx, ry] = screenGravity(...device(0, 1, c), angle, calib)
        expect(tiltAngle(rx, ry)).toBeCloseTo(0, 5)
        const [tx, ty] = screenGravity(...device(Math.sin(rad(20)), Math.cos(rad(20)), c), angle, calib)
        expect(tiltAngle(tx, ty)).toBeCloseTo(20, 5)
        const [lx, ly] = screenGravity(...device(Math.sin(rad(-20)), Math.cos(rad(-20)), c), angle, calib)
        expect(tiltAngle(lx, ly)).toBeCloseTo(-20, 5)
      })
    }
  }
  it('al cambiar de orientación se recalibra', () => {
    const calib = newTiltCalib()
    screenGravity(...device(0, 1, 1), 90, calib)
    const [x, y] = screenGravity(...device(0, 1, -1), 270, calib)
    expect(tiltAngle(x, y)).toBeCloseTo(0, 5)
  })
  it('vertical y 180° siguen igual', () => {
    const calib = newTiltCalib()
    expect(screenGravity(0.3, 0.9, 0, calib)).toEqual([0.3, 0.9])
    expect(screenGravity(0.3, 0.9, 180, calib)).toEqual([-0.3, -0.9])
  })
  it('casi plano no fija el signo y da giro 0; una muestra de pie después sí, con las dos convenciones', () => {
    for (const c of [1, -1]) {
      const calib = newTiltCalib()
      const [fx, fy] = screenGravity(0.8, 0.5, 90, calib)
      expect(fx).toBe(0)
      expect(tiltAngle(fx, fy)).toBe(0)
      expect(calib.sign).toBeNull()
      screenGravity(-1, 0.2, 90, calib)
      expect(calib.sign).toBeNull()
      const [rx, ry] = screenGravity(...device(0, 1, c), 90, calib)
      expect(tiltAngle(rx, ry)).toBeCloseTo(0, 5)
      const [tx, ty] = screenGravity(...device(Math.sin(rad(20)), Math.cos(rad(20)), c), 90, calib)
      expect(tiltAngle(tx, ty)).toBeCloseTo(20, 5)
    }
  })
})

describe('joystick', () => {
  function mkStick(car: { angle: number; vx: number; vy: number } | null = { angle: Math.PI / 2, vx: 0, vy: 300 }) {
    const pad = createRacePad({ mode: 'stick', car: () => car })
    pads.push(pad)
    document.body.appendChild(pad.el)
    return { pad, zone: pad.el.querySelector<HTMLElement>('.rc-stick')! }
  }

  it('bajando, empujar a la derecha de la pantalla gira a la izquierda del coche; soltar endereza', () => {
    const { pad, zone } = mkStick()
    zone.dispatchEvent(ptr('pointerdown', 1, 100, 100))
    expect(pad.active()).toBe(true)
    expect(pad.get('moveX')).toBe(0) // aún sin dirección
    zone.dispatchEvent(ptr('pointermove', 1, 140, 100))
    expect(pad.get('moveX')).toBe(-1)
    zone.dispatchEvent(ptr('pointermove', 1, 60, 100))
    expect(pad.get('moveX')).toBe(1)
    zone.dispatchEvent(ptr('pointerup', 1, 60, 100))
    expect(pad.get('moveX')).toBe(0)
  })

  it('tras irse lejos, volver un poco ya cambia de sentido (la base sigue al pulgar)', () => {
    const { pad, zone } = mkStick()
    zone.dispatchEvent(ptr('pointerdown', 1, 100, 100))
    zone.dispatchEvent(ptr('pointermove', 1, 300, 100))
    expect(pad.get('moveX')).toBe(-1)
    zone.dispatchEvent(ptr('pointermove', 1, 230, 100))
    expect(pad.get('moveX')).toBe(1)
  })

  it.each(['pointercancel', 'lostpointercapture'])('%s suelta el joystick', (type) => {
    const { pad, zone } = mkStick()
    zone.dispatchEvent(ptr('pointerdown', 1, 100, 100))
    zone.dispatchEvent(ptr('pointermove', 1, 140, 100))
    zone.dispatchEvent(ptr(type, 1))
    expect(pad.get('moveX')).toBe(0)
  })

  it('un segundo dedo no toma el joystick', () => {
    const { pad, zone } = mkStick()
    zone.dispatchEvent(ptr('pointerdown', 1, 100, 100))
    zone.dispatchEvent(ptr('pointermove', 1, 140, 100))
    zone.dispatchEvent(ptr('pointerdown', 2, 20, 20))
    zone.dispatchEvent(ptr('pointerup', 2, 20, 20))
    expect(pad.get('moveX')).toBe(-1)
  })

  it('sin coche todavía, recto; y cambiar de modo lo suelta', async () => {
    const { pad, zone } = mkStick(null)
    zone.dispatchEvent(ptr('pointerdown', 1, 100, 100))
    zone.dispatchEvent(ptr('pointermove', 1, 140, 100))
    expect(pad.get('moveX')).toBe(0)
    await pad.setMode('arrows')
    expect(pad.el.querySelector('.rc-stick')).toBeNull()
    expect(localStorage.getItem('rc-steer')).toBe('arrows')
  })
})

describe('interruptor del fantasma en el menú', () => {
  it('se enciende y apaga desde el selector de mandos', () => {
    let on = true
    const pad = createRacePad({ mode: 'arrows', ghost: { on: () => on, toggle: () => (on = !on) } })
    pads.push(pad)
    document.body.appendChild(pad.el)
    const open = () => pad.el.querySelector<HTMLButtonElement>('.rc-mode-btn')!.click()
    const opt = () => pad.el.querySelector<HTMLButtonElement>('.rc-mode-ghost')!
    open()
    expect(opt().textContent).toBe('Fantasma: sí')
    expect(opt().getAttribute('aria-pressed')).toBe('true')
    opt().click()
    expect(on).toBe(false)
    expect(pad.el.querySelector('.rc-mode-menu')).toBeNull()
    open()
    expect(opt().textContent).toBe('Fantasma: no')
    expect(pad.mode()).toBe('arrows')
  })
})
