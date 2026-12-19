import type { InputAction, InputSource } from '../../core/contracts'

export type RacePad = InputSource & { el: HTMLElement; active(): boolean }

type Key = 'left' | 'right' | 'brake' | 'drift'

/** Botones: ◀ ▶ a la izquierda (girar); «Frenar» y «Derrapar» a la derecha. */
const GROUPS: { cls: string; buttons: { key: Key; text: string; label: string }[] }[] = [
  {
    cls: 'rc-pad-steer',
    buttons: [
      { key: 'left', text: '◀', label: 'Girar a la izquierda' },
      { key: 'right', text: '▶', label: 'Girar a la derecha' },
    ],
  },
  {
    cls: 'rc-pad-pedals',
    buttons: [
      { key: 'brake', text: 'Frenar', label: 'Frenar' },
      { key: 'drift', text: 'Derrapar', label: 'Derrapar' },
    ],
  },
]

function capture(el: HTMLElement, id: number): void {
  try { el.setPointerCapture?.(id) } catch { /* puntero ya inactivo: no pasa nada */ }
}

/**
 * Pad táctil de las carreras (solo se ve con pantalla táctil; lo decide el CSS). Cuatro
 * botones de mantener: ◀ ▶ dan `moveX`, «Frenar» da `moveY +1` (frena y, parado, marcha atrás)
 * y «Derrapar» es el freno de mano (`action1`). `active()` pasa a verdadero al primer toque y
 * así se queda: con él, el lector de entrada acelera solo mientras no se frena.
 */
export function createRacePad(): RacePad {
  const el = document.createElement('div')
  el.className = 'rc-pad'
  let touched = false
  /** Botón → puntero que lo mantiene. */
  const held = new Map<Key, number>()
  const cleanups: (() => void)[] = []

  // El pad va dentro del contenedor donde la entrada de teclado y ratón escucha pointerdown:
  // un toque en el pad no debe contar como clic (botón 0 = freno de mano).
  const stop = (e: Event) => e.stopPropagation()
  el.addEventListener('pointerdown', stop)
  cleanups.push(() => el.removeEventListener('pointerdown', stop))

  for (const g of GROUPS) {
    const box = document.createElement('div')
    box.className = g.cls
    for (const { key, text, label } of g.buttons) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `rc-btn rc-btn-${key}`
      b.textContent = text
      b.setAttribute('aria-label', label)
      b.style.touchAction = 'none'
      const down = (e: PointerEvent) => {
        e.preventDefault()
        touched = true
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
      cleanups.push(() => {
        b.removeEventListener('pointerdown', down)
        b.removeEventListener('pointerup', up)
        b.removeEventListener('pointercancel', up)
        b.removeEventListener('contextmenu', noMenu)
      })
      box.appendChild(b)
    }
    el.appendChild(box)
  }

  const on = (k: Key) => (held.has(k) ? 1 : 0)
  return {
    el,
    active: () => touched,
    get(a: InputAction) {
      switch (a) {
        case 'moveX': return on('right') - on('left')
        case 'moveY': return on('brake')
        case 'action1': return on('drift')
        default: return 0
      }
    },
    hasPointer: () => false,
    destroy() {
      cleanups.forEach((c) => c())
      held.clear()
      el.querySelectorAll('.rc-pressed').forEach((b) => b.classList.remove('rc-pressed'))
      el.remove()
    },
  }
}
