import type { InputAction, InputSource } from '../../core/contracts'

export type PadLabels = { action1: string; dribble: string; /** Sin texto, no hay botón (entrenando no hay a quién robar). */ steal?: string }
export type PadButton = 'action1' | 'dribble' | 'steal'
export type TouchPad = InputSource & {
  el: HTMLElement
  setLabel(a: PadButton, text: string): void
  /**
   * El botón principal es también un mini-joystick: dirección (unitaria, en pantalla) del arrastre
   * mientras se mantiene, o null sin arrastrar. Aguanta `AIM_HOLD_MS` tras soltar, para que
   * el disparo (que sale al soltar) aún la vea.
   */
  aimDir(): { x: number; y: number } | null
}

/** Arrastre (px) a partir del cual el botón principal fija una dirección. */
export const AIM_DRAG_MIN = 14
export const AIM_HOLD_MS = 250

/** Radio del recorrido del joystick (px) y zona muerta (fracción del radio). */
const STICK_RADIUS = 48
const DEAD_ZONE = 0.15

const BUTTONS: { cls: string; action: PadButton }[] = [
  { cls: 'ct-btn-action1', action: 'action1' },
  { cls: 'ct-btn-dribble', action: 'dribble' },
  { cls: 'ct-btn-steal', action: 'steal' },
]

function capture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id) } catch { /* puntero ya inactivo: no pasa nada */ }
}

/**
 * Joystick flotante a la izquierda (una zona: la base aparece donde toca el dedo) y botones
 * la acción principal (mantener para cargar), «dribble» y «steal» a la derecha; los textos los
 * pone cada juego (`labels`). La colocación (encima del campo) está en court.css.
 */
export function createTouchPad(labels: PadLabels): TouchPad {
  const el = document.createElement('div')
  el.className = 'ct-touchpad'

  // Zona del joystick; la base (con el pomo) se coloca bajo el dedo. Sin nombre accesible: con
  // lector de pantalla se juega con el teclado.
  const stick = document.createElement('div')
  stick.className = 'ct-stick'
  stick.style.touchAction = 'none'
  stick.setAttribute('aria-hidden', 'true')
  const base = document.createElement('div')
  base.className = 'ct-stick-base'
  const knob = document.createElement('div')
  knob.className = 'ct-stick-knob'
  base.appendChild(knob)
  stick.appendChild(base)
  el.appendChild(stick)

  const actions = document.createElement('div')
  actions.className = 'ct-actions'
  el.appendChild(actions)

  // El pad va dentro del contenedor donde la entrada de teclado y ratón escucha pointerdown:
  // un toque en el pad no debe contar como clic (botón 0 = chute). Se corta su pointerdown y,
  // solo para esos punteros, su pointerup/pointercancel (un clic empezado fuera sí se suelta).
  const own = new Set<number>()
  const onPadDown = (e: PointerEvent) => { own.add(e.pointerId); e.stopPropagation() }
  const onPadUp = (e: PointerEvent) => { if (own.delete(e.pointerId)) e.stopPropagation() }
  el.addEventListener('pointerdown', onPadDown)
  el.addEventListener('pointerup', onPadUp)
  el.addEventListener('pointercancel', onPadUp)

  // --- joystick: el centro es donde el dedo toca primero ---
  let stickId: number | null = null
  let ox = 0
  let oy = 0
  let mx = 0
  let my = 0
  const setKnob = (dx: number, dy: number) => { knob.style.transform = `translate(${dx}px, ${dy}px)` }
  const releaseStick = () => {
    stickId = null; mx = 0; my = 0; setKnob(0, 0); stick.classList.remove('ct-pressed')
    base.style.left = ''
    base.style.top = ''
  }

  const onStickDown = (e: PointerEvent) => {
    if (stickId !== null) return
    e.preventDefault()
    stickId = e.pointerId
    stick.classList.add('ct-pressed')
    ox = e.clientX
    oy = e.clientY
    const r = stick.getBoundingClientRect()
    base.style.left = `${ox - r.left}px`
    base.style.top = `${oy - r.top}px`
    capture(stick, e.pointerId)
  }
  const onStickMove = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return
    let dx = e.clientX - ox
    let dy = e.clientY - oy
    const len = Math.hypot(dx, dy)
    if (len > STICK_RADIUS) { dx = (dx / len) * STICK_RADIUS; dy = (dy / len) * STICK_RADIUS }
    setKnob(dx, dy)
    const mag = Math.min(1, len / STICK_RADIUS)
    if (mag < DEAD_ZONE) { mx = 0; my = 0; return }
    mx = dx / STICK_RADIUS
    my = dy / STICK_RADIUS
  }
  const onStickEnd = (e: PointerEvent) => { if (e.pointerId === stickId) releaseStick() }
  stick.addEventListener('pointerdown', onStickDown)
  stick.addEventListener('pointermove', onStickMove)
  stick.addEventListener('pointerup', onStickEnd)
  stick.addEventListener('pointercancel', onStickEnd)

  // --- botones de acción ---
  const held = new Map<InputAction, number>() // acción → pointerId que la mantiene
  const cleanups: (() => void)[] = []
  const buttons = new Map<PadButton, HTMLButtonElement>()
  // Apuntado del botón principal: desde donde se pulsó.
  let aim: { x: number; y: number } | null = null
  let aimFrom = { x: 0, y: 0 }
  let aimUntil = Infinity
  for (const { cls, action } of BUTTONS) {
    const label = labels[action]
    if (label === undefined) continue
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `ct-btn ${cls}`
    b.setAttribute('aria-label', label)
    b.textContent = label
    b.style.touchAction = 'none'
    b.style.minWidth = '64px'
    b.style.minHeight = '64px'
    const down = (e: PointerEvent) => {
      e.preventDefault()
      held.set(action, e.pointerId)
      if (action === 'action1') {
        aim = null
        aimFrom = { x: e.clientX, y: e.clientY }
        aimUntil = Infinity
      }
      b.classList.add('ct-pressed')
      capture(b, e.pointerId)
    }
    const up = (e: PointerEvent) => {
      if (held.get(action) !== e.pointerId) return
      held.delete(action)
      if (action === 'action1') aimUntil = performance.now() + AIM_HOLD_MS
      b.classList.remove('ct-pressed')
    }
    if (action === 'action1') {
      const move = (e: PointerEvent) => {
        if (held.get(action) !== e.pointerId) return
        const dx = e.clientX - aimFrom.x
        const dy = e.clientY - aimFrom.y
        const len = Math.hypot(dx, dy)
        aim = len > AIM_DRAG_MIN ? { x: dx / len, y: dy / len } : null
      }
      b.addEventListener('pointermove', move)
      cleanups.push(() => b.removeEventListener('pointermove', move))
    }
    const noMenu = (e: Event) => e.preventDefault()
    b.addEventListener('pointerdown', down)
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    b.addEventListener('contextmenu', noMenu)
    cleanups.push(() => {
      b.removeEventListener('pointerdown', down)
      b.removeEventListener('pointerup', up)
      b.removeEventListener('pointercancel', up)
      b.removeEventListener('contextmenu', noMenu)
    })
    buttons.set(action, b)
    actions.appendChild(b)
  }

  return {
    el,
    aimDir: () => (aim && performance.now() <= aimUntil ? aim : null),
    setLabel(a, text) {
      const b = buttons.get(a)
      // Se llama en cada fotograma: solo se toca el DOM si cambia.
      if (!b || b.textContent === text) return
      b.textContent = text
      b.setAttribute('aria-label', text)
    },
    get(a) {
      switch (a) {
        case 'moveX': return mx
        case 'moveY': return my
        case 'aimX': case 'aimY': return 0
        default: return held.has(a) ? 1 : 0
      }
    },
    hasPointer: () => false,
    destroy() {
      stick.removeEventListener('pointerdown', onStickDown)
      stick.removeEventListener('pointermove', onStickMove)
      stick.removeEventListener('pointerup', onStickEnd)
      stick.removeEventListener('pointercancel', onStickEnd)
      el.removeEventListener('pointerdown', onPadDown)
      el.removeEventListener('pointerup', onPadUp)
      el.removeEventListener('pointercancel', onPadUp)
      own.clear()
      cleanups.forEach((c) => c())
      held.clear()
      aim = null
      actions.querySelectorAll('.ct-pressed').forEach((b) => b.classList.remove('ct-pressed'))
      releaseStick()
      el.remove()
    },
  }
}

const AXES: InputAction[] = ['moveX', 'moveY']

/** Suma dos fuentes: ejes sumados y acotados a −1..1, botones con OR. aim/hasPointer de `a`. */
export function mergeInputs(a: InputSource, b: InputSource): InputSource {
  return {
    get(action) {
      if (AXES.includes(action)) return Math.max(-1, Math.min(1, a.get(action) + b.get(action)))
      if (action === 'aimX' || action === 'aimY') return a.get(action)
      return a.get(action) || b.get(action) ? 1 : 0
    },
    hasPointer: a.hasPointer ? () => a.hasPointer!() : undefined,
    destroy() { a.destroy(); b.destroy() },
  }
}
