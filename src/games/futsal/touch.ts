import type { InputAction, InputSource } from '../../core/contracts'

export type TouchPad = InputSource & { el: HTMLElement }

/** Radio del recorrido del joystick (px) y zona muerta (fracción del radio). */
const STICK_RADIUS = 48
const DEAD_ZONE = 0.15

const BUTTONS: { cls: string; label: string; action: InputAction }[] = [
  { cls: 'fs-btn-shoot', label: 'Chutar', action: 'action1' },
  { cls: 'fs-btn-dribble', label: 'Regate', action: 'dribble' },
  { cls: 'fs-btn-steal', label: 'Robar', action: 'steal' },
]

function capture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id) } catch { /* puntero ya inactivo: no pasa nada */ }
}

/**
 * Joystick flotante a la izquierda (una zona: la base aparece donde toca el dedo) y botones
 * «Chutar» (mantener para cargar), «Regate» y «Robar» a la derecha. La colocación (fuera del
 * campo) la decide futsal.css.
 */
export function createTouchPad(): TouchPad {
  const el = document.createElement('div')
  el.className = 'fs-touchpad'

  // Zona del joystick; la base (con el pomo) se coloca bajo el dedo. Sin nombre accesible: con
  // lector de pantalla se juega con el teclado.
  const stick = document.createElement('div')
  stick.className = 'fs-stick'
  stick.style.touchAction = 'none'
  stick.setAttribute('aria-hidden', 'true')
  const base = document.createElement('div')
  base.className = 'fs-stick-base'
  const knob = document.createElement('div')
  knob.className = 'fs-stick-knob'
  base.appendChild(knob)
  stick.appendChild(base)
  el.appendChild(stick)

  const actions = document.createElement('div')
  actions.className = 'fs-actions'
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
    stickId = null; mx = 0; my = 0; setKnob(0, 0); stick.classList.remove('fs-pressed')
    base.style.left = ''
    base.style.top = ''
  }

  const onStickDown = (e: PointerEvent) => {
    if (stickId !== null) return
    e.preventDefault()
    stickId = e.pointerId
    stick.classList.add('fs-pressed')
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
  for (const { cls, label, action } of BUTTONS) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `fs-btn ${cls}`
    b.setAttribute('aria-label', label)
    b.textContent = label
    b.style.touchAction = 'none'
    b.style.minWidth = '64px'
    b.style.minHeight = '64px'
    const down = (e: PointerEvent) => {
      e.preventDefault()
      held.set(action, e.pointerId)
      b.classList.add('fs-pressed')
      capture(b, e.pointerId)
    }
    const up = (e: PointerEvent) => {
      if (held.get(action) !== e.pointerId) return
      held.delete(action)
      b.classList.remove('fs-pressed')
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
    actions.appendChild(b)
  }

  return {
    el,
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
      actions.querySelectorAll('.fs-pressed').forEach((b) => b.classList.remove('fs-pressed'))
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
