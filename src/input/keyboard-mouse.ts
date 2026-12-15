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

export function createKeyboardMouseInput(container: HTMLElement): InputSource {
  const down = new Set<string>()
  const buttons = new Set<number>()
  let aimX = 0
  let aimY = 0

  const onKeyDown = (e: KeyboardEvent) => { down.add(e.code) }
  const onKeyUp = (e: KeyboardEvent) => { down.delete(e.code) }
  const onMouseMove = (e: MouseEvent) => {
    const r = container.getBoundingClientRect()
    aimX = e.clientX - r.left
    aimY = e.clientY - r.top
  }
  const onMouseDown = (e: MouseEvent) => { buttons.add(e.button) }
  const onMouseUp = (e: MouseEvent) => { buttons.delete(e.button) }
  const onContextMenu = (e: Event) => e.preventDefault()
  const onBlur = () => { down.clear(); buttons.clear() }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  container.addEventListener('mousemove', onMouseMove)
  container.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)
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
    destroy() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      container.removeEventListener('mousemove', onMouseMove)
      container.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      container.removeEventListener('contextmenu', onContextMenu)
      down.clear(); buttons.clear(); aimX = 0; aimY = 0
    },
  }
}
