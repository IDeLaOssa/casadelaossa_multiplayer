import type { InputAction, InputSource } from '../core/contracts'

const KEY_ACTIONS: Record<string, InputAction> = {
  Space: 'action1',
  KeyE: 'action2',
  ShiftLeft: 'dribble',
  ShiftRight: 'dribble',
  KeyQ: 'steal',
}

const MOVE_KEYS: Record<string, [InputAction, number]> = {
  KeyW: ['moveY', -1], ArrowUp: ['moveY', -1],
  KeyS: ['moveY', 1], ArrowDown: ['moveY', 1],
  KeyA: ['moveX', -1], ArrowLeft: ['moveX', -1],
  KeyD: ['moveX', 1], ArrowRight: ['moveX', 1],
}

const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const PRESSABLE = 'button, a[href]'
/** Teclas que activan el botón o el enlace con el foco. */
const PRESS_KEYS = new Set(['Space', 'Enter', 'NumpadEnter'])

/** ¿La tecla ya tiene dueño: un campo, o el botón o enlace que activa? Entonces no llega al juego. */
function taken(e: KeyboardEvent): boolean {
  const t = e.target
  if (!(t instanceof Element)) return false
  return t.closest(FIELDS) !== null || (PRESS_KEYS.has(e.code) && t.closest(PRESSABLE) !== null)
}

export function createKeyboardMouseInput(container: HTMLElement): InputSource {
  const down = new Set<string>()
  const buttons = new Set<number>()
  let aimX = 0
  let aimY = 0
  let hasPointer = false

  const onKeyDown = (e: KeyboardEvent) => { if (!taken(e)) down.add(e.code) }
  // Pulsado con el ratón, un botón no se queda con el foco: Espacio sigue siendo del juego.
  const onMouseDown = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest(PRESSABLE)) return
    e.preventDefault()
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.matches(PRESSABLE)) focused.blur()
  }
  const onKeyUp = (e: KeyboardEvent) => { down.delete(e.code) }
  // Pointer events: ratón, dedo y lápiz por el mismo camino.
  const aimAt = (e: PointerEvent) => {
    const r = container.getBoundingClientRect()
    aimX = e.clientX - r.left
    aimY = e.clientY - r.top
    hasPointer = true
  }
  const onPointerMove = (e: PointerEvent) => aimAt(e)
  const onPointerDown = (e: PointerEvent) => {
    // Con el dedo no hay movimiento previo: tocar ya apunta.
    aimAt(e)
    buttons.add(e.button)
  }
  const onPointerUp = (e: PointerEvent) => { buttons.delete(e.button) }
  const onContextMenu = (e: Event) => e.preventDefault()
  const onBlur = () => { down.clear(); buttons.clear() }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  container.addEventListener('pointermove', onPointerMove)
  container.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  container.addEventListener('contextmenu', onContextMenu)

  const axis = (a: InputAction): number => {
    let v = 0
    for (const [code, [action, sign]] of Object.entries(MOVE_KEYS)) {
      if (action === a && down.has(code)) v += sign
    }
    return Math.max(-1, Math.min(1, v))
  }
  const pressed = (a: InputAction, button?: number): number => {
    if (button !== undefined && buttons.has(button)) return 1
    return Object.entries(KEY_ACTIONS).some(([code, act]) => act === a && down.has(code)) ? 1 : 0
  }

  return {
    get(a) {
      switch (a) {
        case 'moveX': case 'moveY': return axis(a)
        case 'aimX': return aimX
        case 'aimY': return aimY
        case 'action1': return pressed(a, 0)
        case 'action2': return pressed(a, 2)
        default: return pressed(a)
      }
    },
    hasPointer: () => hasPointer,
    destroy() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      container.removeEventListener('pointermove', onPointerMove)
      container.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      container.removeEventListener('contextmenu', onContextMenu)
      down.clear(); buttons.clear(); aimX = 0; aimY = 0; hasPointer = false
    },
  }
}
