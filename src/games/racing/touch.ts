import type { InputAction, InputSource } from '../../core/contracts'
import { prefersReducedMotion } from '../../ui/motion'
import {
  STICK_DEAD_PX,
  createLowPass,
  createStickSteer,
  followBase,
  loadSteerMode,
  pointerAngle,
  saveSteerMode,
  tiltAngle,
  tiltSteer,
  wheelAngleFromPointer,
  wheelSteer,
  type Heading,
  type SteerMode,
} from './steering'

/** Fuente del sensor de movimiento. `(gx, gy)`: gravedad en el plano de la pantalla, con
 *  `atan2(gx, gy)` positivo al inclinar el móvil a la derecha (en el sentido de las agujas). */
export type SensorSource = {
  request(): Promise<boolean>
  subscribe(cb: (gx: number, gy: number) => void): () => void
}

export type RacePad = InputSource & {
  el: HTMLElement
  active(): boolean
  mode(): SteerMode
  /** Cambia el modo de dirección y devuelve el que queda en efecto (`'wheel'` si se deniega la inclinación). */
  setMode(m: SteerMode): Promise<SteerMode>
}

type Key = 'left' | 'right' | 'brake' | 'drift'

const PEDALS: { key: Key; text: string; label: string }[] = [
  { key: 'brake', text: 'Frenar', label: 'Frenar' },
  { key: 'drift', text: 'Derrapar', label: 'Derrapar' },
]
const ARROWS: { key: Key; text: string; label: string }[] = [
  { key: 'left', text: '◀', label: 'Girar a la izquierda' },
  { key: 'right', text: '▶', label: 'Girar a la derecha' },
]
const MODE_LABEL: Record<SteerMode, string> = { stick: 'Joystick', wheel: 'Volante', tilt: 'Inclinar', arrows: 'Flechas' }
const MODE_ORDER: SteerMode[] = ['stick', 'wheel', 'tilt', 'arrows']

const WHEEL_RETURN_MS = 150
const TILT_TAU_MS = 80
const TILT_STALE_MS = 500
const SENSOR_WAIT_MS = 1000
const NOTICE_MS = 4000
const DENIED_NOTICE = 'Sin permiso de movimiento: uso el volante en pantalla'

function capture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id) } catch { /* puntero ya inactivo: no pasa nada */ }
}

function screenAngle(): number {
  const a = (typeof screen !== 'undefined' ? screen.orientation?.angle : undefined) ?? (window as { orientation?: number }).orientation ?? 0
  return ((a % 360) + 360) % 360
}

/**
 * Gira un vector del dispositivo (ya normalizado: gx>0 = inclinado a la derecha) al plano de la pantalla.
 * En apaisado (90/270) el signo depende de la convención del navegador, así que lo fija `calib`:
 * con el móvil «de pie» en esa pose, el vector de pantalla debe tener sy ≥ 0 (reposo = 0°).
 * Negar ambas componentes es un giro de 180°, el sentido izquierda/derecha se conserva.
 */
export interface TiltCalib { sign: 1 | -1 | null; angle: number | null }
export const newTiltCalib = (): TiltCalib => ({ sign: null, angle: null })

export function screenGravity(x: number, y: number, angle: number, calib: TiltCalib): [number, number] {
  if (angle === 90 || angle === 270) {
    if (calib.angle !== angle) { calib.angle = angle; calib.sign = null }
    if (calib.sign === null) {
      // Entradas en m/s²: no se fija el signo hasta que el móvil esté de verdad de pie (|x| ≥ 0,5 g).
      if (Math.abs(x) < 0.5 * 9.8) return [0, Math.hypot(x, y)]
      calib.sign = x >= 0 ? 1 : -1
    }
    const s = calib.sign
    return [-y * s, x * s]
  }
  calib.angle = angle
  calib.sign = null
  return angle === 180 ? [-x, -y] : [x, y]
}

/** Sensor real: `devicemotion` (gravedad) y, si no la da, `deviceorientation`. */
export function createDeviceSensors(): SensorSource {
  // iPadOS se presenta como Mac, pero con pantalla táctil.
  const isIOS =
    typeof navigator !== 'undefined' &&
    (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform || navigator.userAgent)))
  return {
    async request() {
      if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') return false
      const req = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission
      if (typeof req === 'function') {
        try {
          if ((await req.call(DeviceMotionEvent)) !== 'granted') return false
        } catch {
          return false
        }
      }
      // Con permiso o sin hacerle falta: que de verdad llegue una muestra.
      return new Promise<boolean>((resolve) => {
        const done = (ok: boolean) => {
          clearTimeout(timer)
          window.removeEventListener('devicemotion', onEv)
          window.removeEventListener('deviceorientation', onEv)
          resolve(ok)
        }
        // Solo vale una muestra con datos: Chrome de escritorio dispara un evento vacío.
        const onEv = (e: Event) => {
          if (e.type === 'devicemotion') {
            const g = (e as DeviceMotionEvent).accelerationIncludingGravity
            if (g && g.x != null && g.y != null) done(true)
          } else {
            const o = e as DeviceOrientationEvent
            if (o.gamma != null && o.beta != null) done(true)
          }
        }
        const timer = setTimeout(() => done(false), SENSOR_WAIT_MS)
        window.addEventListener('devicemotion', onEv)
        window.addEventListener('deviceorientation', onEv)
      })
    },
    subscribe(cb) {
      let motionSeen = false
      const calib = newTiltCalib()
      const onMotion = (e: DeviceMotionEvent) => {
        const g = e.accelerationIncludingGravity
        if (!g || g.x == null || g.y == null) return
        motionSeen = true
        // Android da la reacción al peso (y>0 en reposo, x<0 al inclinar a la derecha); iOS, la
        // gravedad (signos contrarios). Se normaliza a «gx>0 = inclinado a la derecha».
        const [x, y] = isIOS ? [g.x, -g.y] : [-g.x, g.y]
        const [sx, sy] = screenGravity(x, y, screenAngle(), calib)
        cb(sx, sy)
      }
      const onOrient = (e: DeviceOrientationEvent) => {
        if (motionSeen || e.gamma == null || e.beta == null) return
        const a = screenAngle()
        const portrait = a === 0 || a === 180
        const deg = portrait ? e.gamma : e.beta
        const flip = a === 180 || a === 90 ? -1 : 1
        const r = (deg * flip * Math.PI) / 180
        cb(Math.sin(r), Math.cos(r))
      }
      window.addEventListener('devicemotion', onMotion)
      window.addEventListener('deviceorientation', onOrient)
      return () => {
        window.removeEventListener('devicemotion', onMotion)
        window.removeEventListener('deviceorientation', onOrient)
      }
    },
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Volante dibujado: aro, tres radios y una marca amarilla arriba para ver el giro. */
function wheelSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '-50 -50 100 100')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('rc-wheel-svg')
  svg.innerHTML =
    '<circle r="44" fill="rgba(15,23,42,.55)" stroke="#e5e7eb" stroke-width="7"/>' +
    '<path d="M-44 0 H44 M0 0 V44" stroke="#e5e7eb" stroke-width="7" stroke-linecap="round"/>' +
    '<circle r="9" fill="#e5e7eb"/>' +
    '<rect x="-4" y="-48" width="8" height="14" rx="2" fill="#facc15"/>'
  return svg
}

/**
 * Pad táctil de las carreras (solo se ve con pantalla táctil; lo decide el CSS). A la izquierda
 * la dirección, en uno de cuatro modos (selector en el centro, se recuerda en localStorage):
 * joystick (se empuja hacia donde va la pista en la pantalla; necesita `car`, el rumbo de mi coche),
 * volante en pantalla (arrastrar en círculo, ±90° = giro completo), inclinar el móvil o
 * flechas ◀ ▶. A la derecha, «Frenar» (`moveY +1`: frena y, parado, marcha atrás) y «Derrapar»
 * (freno de mano, `action1`). `active()` pasa a verdadero al primer toque (o, inclinando, al
 * primer dato del sensor) y así se queda: con él, el lector de entrada acelera solo mientras
 * no se frena.
 */
export function createRacePad(
  opts: {
    mode?: SteerMode
    sensors?: SensorSource
    car?: () => Heading | null
    /** Interruptor del fantasma, en el mismo menú. */
    ghost?: { on(): boolean; toggle(): void }
  } = {},
): RacePad {
  const sensors = opts.sensors ?? createDeviceSensors()
  const el = document.createElement('div')
  el.className = 'rc-pad'
  let touched = false
  let mode: SteerMode = opts.mode ?? loadSteerMode()
  let modeToken = 0
  let destroyed = false
  let implicitPending = false
  /** Botón → puntero que lo mantiene. */
  const held = new Map<Key, number>()
  const cleanups: (() => void)[] = []
  const listen = <K extends keyof DocumentEventMap>(t: Document, type: K, fn: (e: DocumentEventMap[K]) => void) => {
    t.addEventListener(type, fn)
    cleanups.push(() => t.removeEventListener(type, fn))
  }

  // El pad va dentro del contenedor donde la entrada de teclado y ratón escucha pointerdown:
  // un toque en el pad no debe contar como clic (botón 0 = freno de mano).
  const stop = (e: Event) => e.stopPropagation()
  el.addEventListener('pointerdown', stop)
  cleanups.push(() => el.removeEventListener('pointerdown', stop))

  const steerBox = document.createElement('div')
  steerBox.className = 'rc-pad-steer'
  const modeBox = document.createElement('div')
  modeBox.className = 'rc-pad-mode'
  const pedalBox = document.createElement('div')
  pedalBox.className = 'rc-pad-pedals'
  const notice = document.createElement('p')
  notice.className = 'rc-pad-notice'
  notice.setAttribute('role', 'status')
  notice.hidden = true
  el.append(steerBox, modeBox, pedalBox, notice)

  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const showNotice = (text: string) => {
    notice.textContent = text
    notice.hidden = false
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => { notice.hidden = true }, NOTICE_MS)
  }

  /** Botón de mantener (◀ ▶, Frenar, Derrapar). Devuelve un quitador de listeners. */
  const holdButton = (parent: HTMLElement, key: Key, text: string, label: string, onTouch: () => void): (() => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `rc-btn rc-btn-${key}`
    b.textContent = text
    b.setAttribute('aria-label', label)
    b.style.touchAction = 'none'
    const down = (e: PointerEvent) => {
      e.preventDefault()
      onTouch()
      held.set(key, e.pointerId)
      b.classList.add('rc-pressed')
      capture(b, e.pointerId)
    }
    const up = (e: PointerEvent) => {
      if (held.get(key) !== e.pointerId) return
      held.delete(key)
      b.classList.remove('rc-pressed')
    }
    const noMenu = (e: Event) => e.preventDefault()
    b.addEventListener('pointerdown', down)
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    b.addEventListener('contextmenu', noMenu)
    parent.appendChild(b)
    return () => {
      b.removeEventListener('pointerdown', down)
      b.removeEventListener('pointerup', up)
      b.removeEventListener('pointercancel', up)
      b.removeEventListener('contextmenu', noMenu)
      held.delete(key)
    }
  }
  const markTouched = () => { touched = true }

  const pedalOffs = PEDALS.map((p) => holdButton(pedalBox, p.key, p.text, p.label, markTouched))
  cleanups.push(() => pedalOffs.forEach((o) => o()))

  // ---- Volante en pantalla
  let grabbed: number | null = null
  let rawAngle = 0
  let startAngle = 0
  let startPointer = 0
  let returnFrom = 0
  let returnAt = -Infinity
  let wheelEl: HTMLElement | null = null

  const wheelAngle = (): number => {
    if (grabbed !== null) return Math.max(-90, Math.min(90, rawAngle))
    const t = (performance.now() - returnAt) / WHEEL_RETURN_MS
    return t >= 1 ? 0 : returnFrom * (1 - Math.max(0, t))
  }
  const paintWheel = (deg: number, animate: boolean) => {
    if (!wheelEl) return
    wheelEl.style.transition = animate ? `transform ${WHEEL_RETURN_MS}ms ease-out` : 'none'
    wheelEl.style.transform = `rotate(${deg}deg)`
  }
  const releaseWheel = () => {
    if (grabbed === null) return
    returnFrom = Math.max(-90, Math.min(90, rawAngle))
    grabbed = null
    rawAngle = 0
    if (prefersReducedMotion()) {
      returnAt = -Infinity
      paintWheel(0, false)
    } else {
      returnAt = performance.now()
      paintWheel(0, true)
    }
  }

  // ---- Joystick
  let stickId: number | null = null
  /** Ángulo del joystick (rad, como el del coche) o null: suelto o en la zona muerta. */
  let stickAngle: number | null = null
  let stickSteer = createStickSteer()
  let stickZone: HTMLElement | null = null
  const releaseStick = () => {
    stickId = null
    stickAngle = null
    stickSteer = createStickSteer()
    stickZone?.classList.remove('rc-stick-on')
  }

  // ---- Inclinación
  let unsubTilt: (() => void) | null = null
  let tiltFilter = createLowPass(TILT_TAU_MS)
  let tiltAngleF = 0
  let lastSample = -Infinity
  let everSampled = false
  let indicator: HTMLElement | null = null
  const resetTilt = () => {
    tiltFilter = createLowPass(TILT_TAU_MS)
    tiltAngleF = 0
    lastSample = -Infinity
  }
  const onSample = (gx: number, gy: number) => {
    const now = performance.now()
    if (now - lastSample > TILT_STALE_MS) tiltFilter = createLowPass(TILT_TAU_MS)
    const dt = lastSample === -Infinity ? 16 : Math.max(1, now - lastSample)
    tiltAngleF = tiltFilter(tiltAngle(gx, gy), dt)
    lastSample = now
    everSampled = true
    touched = true
  }
  const tiltValue = (): number => {
    if (document.hidden || performance.now() - lastSample > TILT_STALE_MS) return 0
    return tiltSteer(tiltAngleF)
  }
  const startTilt = () => {
    stopTilt()
    resetTilt()
    unsubTilt = sensors.subscribe(onSample)
  }
  const stopTilt = () => {
    unsubTilt?.()
    unsubTilt = null
  }

  // ---- Zona de dirección según el modo
  let steerOffs: (() => void)[] = []
  const clearSteer = () => {
    steerOffs.forEach((o) => o())
    steerOffs = []
    held.delete('left')
    held.delete('right')
    releaseStick()
    stickZone = null
    grabbed = null
    rawAngle = 0
    returnAt = -Infinity
    wheelEl = null
    indicator = null
    steerBox.replaceChildren()
  }

  const buildWheel = () => {
    const w = document.createElement('div')
    w.className = 'rc-wheel'
    w.setAttribute('role', 'img')
    w.setAttribute('aria-label', 'Volante: arrastra en círculo para girar')
    w.style.touchAction = 'none'
    w.append(wheelSvg())
    const center = () => {
      const r = w.getBoundingClientRect()
      return [r.left + r.width / 2, r.top + r.height / 2] as const
    }
    const down = (e: PointerEvent) => {
      e.preventDefault()
      if (grabbed !== null) return // un segundo dedo no lo toma
      touched = true
      const [cx, cy] = center()
      startAngle = wheelAngle()
      startPointer = pointerAngle(cx, cy, e.clientX, e.clientY)
      rawAngle = startAngle
      grabbed = e.pointerId
      returnAt = -Infinity
      paintWheel(rawAngle, false)
      capture(w, e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== grabbed) return
      const [cx, cy] = center()
      rawAngle = wheelAngleFromPointer(cx, cy, e.clientX, e.clientY, startAngle, startPointer)
      paintWheel(Math.max(-90, Math.min(90, rawAngle)), false)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId === grabbed) releaseWheel()
    }
    const lost = (e: Event) => up(e as PointerEvent)
    const noMenu = (e: Event) => e.preventDefault()
    w.addEventListener('pointerdown', down)
    w.addEventListener('pointermove', move)
    w.addEventListener('pointerup', up)
    w.addEventListener('pointercancel', up)
    w.addEventListener('lostpointercapture', lost)
    w.addEventListener('contextmenu', noMenu)
    steerOffs.push(() => {
      w.removeEventListener('pointerdown', down)
      w.removeEventListener('pointermove', move)
      w.removeEventListener('pointerup', up)
      w.removeEventListener('pointercancel', up)
      w.removeEventListener('lostpointercapture', lost)
      w.removeEventListener('contextmenu', noMenu)
    })
    wheelEl = w
    steerBox.appendChild(w)
  }

  /** Zona amplia: la base aparece donde se apoya el pulgar, sin tener que mirar dónde está el mando. */
  const buildStick = () => {
    const zone = document.createElement('div')
    zone.className = 'rc-stick'
    zone.setAttribute('role', 'img')
    zone.setAttribute('aria-label', 'Joystick: empuja hacia donde va la pista')
    zone.style.touchAction = 'none'
    const base = document.createElement('span')
    base.className = 'rc-stick-base'
    const knob = document.createElement('span')
    knob.className = 'rc-stick-knob'
    base.append(knob)
    const hint = document.createElement('span')
    hint.className = 'rc-stick-hint'
    hint.textContent = 'Empuja hacia donde va la pista'
    zone.append(base, hint)
    let bx = 0
    let by = 0
    const paint = (x: number, y: number) => {
      const r = zone.getBoundingClientRect()
      base.style.left = `${bx - r.left}px`
      base.style.top = `${by - r.top}px`
      knob.style.transform = `translate(${x - bx}px, ${y - by}px)`
    }
    const down = (e: PointerEvent) => {
      e.preventDefault()
      if (stickId !== null) return // un segundo dedo no lo toma
      touched = true
      stickId = e.pointerId
      bx = e.clientX
      by = e.clientY
      zone.classList.add('rc-stick-on', 'rc-stick-used')
      paint(bx, by)
      capture(zone, e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== stickId) return
      const x = e.clientX
      const y = e.clientY
      ;[bx, by] = followBase(bx, by, x, y)
      stickAngle = Math.hypot(x - bx, y - by) < STICK_DEAD_PX ? null : Math.atan2(y - by, x - bx)
      paint(x, y)
    }
    const up = (e: Event) => {
      if ((e as PointerEvent).pointerId !== stickId) return
      releaseStick()
      base.style.left = base.style.top = knob.style.transform = ''
    }
    // Sin lupa, zoom ni desplazamiento al apoyar el pulgar (iOS no siempre respeta touch-action).
    const noDefault = (e: Event) => e.preventDefault()
    const on: [string, (e: never) => void][] = [
      ['pointerdown', down],
      ['pointermove', move],
      ['pointerup', up],
      ['pointercancel', up],
      ['lostpointercapture', up],
      ['contextmenu', noDefault],
      ['touchstart', noDefault],
    ]
    for (const [type, fn] of on) zone.addEventListener(type, fn as EventListener, { passive: false })
    steerOffs.push(() => on.forEach(([type, fn]) => zone.removeEventListener(type, fn as EventListener)))
    stickZone = zone
    steerBox.appendChild(zone)
  }

  const buildArrows = () => {
    for (const a of ARROWS) steerOffs.push(holdButton(steerBox, a.key, a.text, a.label, markTouched))
  }

  const buildTilt = () => {
    const t = document.createElement('div')
    t.className = 'rc-tilt'
    t.setAttribute('role', 'img')
    t.setAttribute('aria-label', 'Inclina el móvil a un lado para girar')
    const dot = document.createElement('span')
    dot.className = 'rc-tilt-dot'
    t.append(dot)
    indicator = dot
    steerBox.appendChild(t)
  }

  const paintTilt = (v: number) => {
    if (indicator) indicator.style.transform = `translateX(${Math.round(v * 40)}px)`
  }

  const render = () => {
    clearSteer()
    el.dataset.steer = mode
    if (mode === 'stick') buildStick()
    else if (mode === 'wheel') buildWheel()
    else if (mode === 'arrows') buildArrows()
    else buildTilt()
    if (mode === 'tilt') startTilt()
    else {
      stopTilt()
      resetTilt()
    }
    renderModeBox()
  }

  // ---- Selector de modo
  let menuOpen = false
  let modeOffs: (() => void)[] = []
  function renderModeBox() {
    modeOffs.forEach((o) => o())
    modeOffs = []
    modeBox.replaceChildren()
    const mk = (text: string, label: string, onClick: () => void, cls: string, pressed?: boolean) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = cls
      b.textContent = text
      b.setAttribute('aria-label', label)
      if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed))
      b.addEventListener('click', onClick)
      modeOffs.push(() => b.removeEventListener('click', onClick))
      ;(menuOpen ? modeBox.querySelector('.rc-mode-menu')! : modeBox).appendChild(b)
    }
    if (!menuOpen) {
      mk(`⚙ ${MODE_LABEL[mode]}`, 'Cambiar el control de giro', () => { menuOpen = true; renderModeBox() }, 'rc-mode-btn')
      return
    }
    const menu = document.createElement('div')
    menu.className = 'rc-mode-menu'
    modeBox.appendChild(menu)
    for (const m of MODE_ORDER) {
      mk(MODE_LABEL[m], MODE_LABEL[m], () => {
        menuOpen = false
        void api.setMode(m)
      }, `rc-mode-opt rc-mode-${m}`, m === mode)
    }
    const ghost = opts.ghost
    if (ghost) {
      const text = `Fantasma: ${ghost.on() ? 'sí' : 'no'}`
      mk(text, text, () => {
        ghost.toggle()
        menuOpen = false
        renderModeBox()
      }, 'rc-mode-opt rc-mode-ghost', ghost.on())
    }
  }

  // Sin foco no hay giro fantasma: se suelta todo y se descartan las muestras.
  listen(document, 'visibilitychange', () => {
    if (!document.hidden) return
    releaseWheel()
    releaseStick()
    held.delete('left')
    held.delete('right')
    resetTilt()
  })
  // Con inclinación guardada, iOS pide el permiso con un gesto: en un toque solo activa al
  // levantar el dedo, así que se pide en `pointerup`. Si se deniega aquí, la sesión sigue con el
  // volante pero no se pisa la preferencia guardada.
  const firstTouch = () => {
    if (mode !== 'tilt' || everSampled || implicitPending || destroyed) return
    implicitPending = true
    void applyMode('tilt', false).finally(() => { implicitPending = false })
  }
  el.addEventListener('pointerup', firstTouch)
  cleanups.push(() => el.removeEventListener('pointerup', firstTouch))

  async function applyMode(m: SteerMode, persist: boolean): Promise<SteerMode> {
    const token = ++modeToken
    let next = m
    if (m === 'tilt') {
      const ok = await sensors.request().catch(() => false)
      if (destroyed || token !== modeToken) return mode // cerrado, o una elección posterior manda
      if (!ok) {
        next = 'wheel'
        showNotice(DENIED_NOTICE)
      }
    }
    mode = next
    if (persist) saveSteerMode(mode)
    menuOpen = false
    render()
    return mode
  }

  const on = (k: Key) => (held.has(k) ? 1 : 0)
  const api: RacePad = {
    el,
    active: () => touched,
    mode: () => mode,
    setMode: (m: SteerMode) => applyMode(m, true),
    get(a: InputAction) {
      switch (a) {
        case 'moveX': {
          let v: number
          if (mode === 'stick') {
            const car = opts.car?.()
            v = car ? stickSteer(stickAngle, car) : 0
          } else if (mode === 'wheel') v = wheelSteer(wheelAngle())
          else if (mode === 'tilt') {
            v = tiltValue()
            paintTilt(v)
          } else v = on('right') - on('left')
          return v
        }
        case 'moveY': return on('brake')
        case 'action1': return on('drift')
        default: return 0
      }
    },
    hasPointer: () => false,
    destroy() {
      destroyed = true
      modeToken++
      cleanups.forEach((c) => c())
      cleanups.length = 0
      steerOffs.forEach((o) => o())
      steerOffs = []
      modeOffs.forEach((o) => o())
      modeOffs = []
      stopTilt()
      clearTimeout(noticeTimer)
      held.clear()
      releaseStick()
      grabbed = null
      rawAngle = 0
      el.querySelectorAll('.rc-pressed').forEach((b) => b.classList.remove('rc-pressed'))
      el.remove()
    },
  }

  render()
  return api
}
