// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InputAction, InputSource } from '../../../src/core/contracts'
import { AIM_DRAG_MIN, AIM_HOLD_MS, createTouchPad, mergeInputs } from '../../../src/games/court/touch'

function ptr(type: string, x = 0, y = 0, id = 1): PointerEvent {
  return new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true })
}
const q = (pad: HTMLElement, cls: string) => pad.querySelector<HTMLElement>(cls)!

let pads: { destroy(): void }[] = []
function mk() {
  const pad = createTouchPad({ action1: 'Chutar', dribble: 'Regate', steal: 'Robar' })
  pads.push(pad)
  document.body.appendChild(pad.el)
  return pad
}
afterEach(() => { pads.forEach((p) => p.destroy()); pads = []; document.body.innerHTML = '' })

describe('joystick', () => {
  it('arrastrar 48 px a la derecha da moveX 1 y moveY 0; soltar vuelve a 0', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 100, 100))
    stick.dispatchEvent(ptr('pointermove', 148, 100))
    expect(pad.get('moveX')).toBe(1)
    expect(pad.get('moveY')).toBe(0)
    stick.dispatchEvent(ptr('pointerup', 148, 100))
    expect(pad.get('moveX')).toBe(0)
    expect(pad.get('moveY')).toBe(0)
  })

  it('más allá del radio se acota a 1 y la diagonal queda normalizada', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 0, 0))
    stick.dispatchEvent(ptr('pointermove', 200, 0))
    expect(pad.get('moveX')).toBe(1)
    stick.dispatchEvent(ptr('pointermove', 100, -100))
    expect(Math.hypot(pad.get('moveX'), pad.get('moveY'))).toBeCloseTo(1, 5)
    expect(pad.get('moveY')).toBeLessThan(0)
  })

  it('dentro de la zona muerta (0,15) da 0', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 0, 0))
    stick.dispatchEvent(ptr('pointermove', 5, 0)) // 5/48 ≈ 0,10
    expect(pad.get('moveX')).toBe(0)
    stick.dispatchEvent(ptr('pointermove', 12, 0)) // 0,25 → fuera
    expect(pad.get('moveX')).toBeGreaterThan(0)
  })

  it('pointercancel suelta el joystick', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 0, 0))
    stick.dispatchEvent(ptr('pointermove', 0, 48))
    expect(pad.get('moveY')).toBe(1)
    stick.dispatchEvent(ptr('pointercancel', 0, 48))
    expect(pad.get('moveY')).toBe(0)
  })

  it('ignora el movimiento de otro puntero', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 0, 0, 1))
    stick.dispatchEvent(ptr('pointermove', 48, 0, 2))
    expect(pad.get('moveX')).toBe(0)
  })
})

describe('botones', () => {
  const cases: [string, InputAction][] = [
    ['.ct-btn-action1', 'action1'],
    ['.ct-btn-dribble', 'dribble'],
    ['.ct-btn-steal', 'steal'],
  ]
  for (const [cls, action] of cases) {
    it(`${cls}: mantener → ${action} 1 y al soltar 0`, () => {
      const pad = mk()
      const b = q(pad.el, cls)
      expect(pad.get(action)).toBe(0)
      b.dispatchEvent(ptr('pointerdown'))
      expect(pad.get(action)).toBe(1)
      b.dispatchEvent(ptr('pointerup'))
      expect(pad.get(action)).toBe(0)
    })
  }

  it('pointercancel suelta el botón', () => {
    const pad = mk()
    const b = q(pad.el, '.ct-btn-action1')
    b.dispatchEvent(ptr('pointerdown'))
    b.dispatchEvent(ptr('pointercancel'))
    expect(pad.get('action1')).toBe(0)
  })

  it('tienen aria-label en español, touch-action none y tamaño mínimo', () => {
    const pad = mk()
    const labels = [...pad.el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual(['Chutar', 'Regate', 'Robar'])
    for (const b of pad.el.querySelectorAll<HTMLElement>('button')) {
      expect(b.style.touchAction).toBe('none')
      expect(parseInt(b.style.minWidth)).toBeGreaterThanOrEqual(44)
      expect(parseInt(b.style.minHeight)).toBeGreaterThanOrEqual(44)
    }
    expect(q(pad.el, '.ct-stick').style.touchAction).toBe('none')
  })

  it("setLabel('steal','Tapón') cambia el texto y el aria-label del botón", () => {
    const pad = mk()
    pad.setLabel('steal', 'Tapón')
    const b = q(pad.el, '.ct-btn-steal')
    expect(b.textContent).toBe('Tapón')
    expect(b.getAttribute('aria-label')).toBe('Tapón')
    expect(q(pad.el, '.ct-btn-dribble').textContent).toBe('Regate')
  })

  it('setLabel con el mismo texto no toca el DOM', () => {
    const pad = mk()
    pad.setLabel('steal', 'Tapón')
    const b = q(pad.el, '.ct-btn-steal')
    const spy = vi.spyOn(b, 'setAttribute')
    pad.setLabel('steal', 'Tapón')
    expect(spy).not.toHaveBeenCalled()
    pad.setLabel('steal', 'Robar')
    expect(spy).toHaveBeenCalledWith('aria-label', 'Robar')
    expect(b.textContent).toBe('Robar')
  })

  it('aim vale 0 y no hay puntero de apuntado', () => {
    const pad = mk()
    expect(pad.get('aimX')).toBe(0)
    expect(pad.get('aimY')).toBe(0)
    expect(pad.hasPointer?.()).toBe(false)
  })
})

describe('destroy', () => {
  it('quita los listeners y suelta todo', () => {
    const pad = createTouchPad({ action1: 'Chutar', dribble: 'Regate', steal: 'Robar' })
    document.body.appendChild(pad.el)
    const stick = q(pad.el, '.ct-stick')
    const btn = q(pad.el, '.ct-btn-action1')
    stick.dispatchEvent(ptr('pointerdown', 0, 0))
    btn.dispatchEvent(ptr('pointerdown'))
    pad.destroy()
    expect(pad.get('action1')).toBe(0)
    stick.dispatchEvent(ptr('pointerdown', 0, 0))
    stick.dispatchEvent(ptr('pointermove', 48, 0))
    btn.dispatchEvent(ptr('pointerdown'))
    expect(pad.get('moveX')).toBe(0)
    expect(pad.get('action1')).toBe(0)
    expect(pad.el.isConnected).toBe(false)
  })
})

function fake(vals: Partial<Record<InputAction, number>>, pointer?: boolean): InputSource {
  return { get: (a) => vals[a] ?? 0, hasPointer: pointer === undefined ? undefined : () => pointer, destroy() {} }
}

describe('mergeInputs', () => {
  it('suma ejes acotados a −1..1', () => {
    const m = mergeInputs(fake({ moveX: 1, moveY: -0.5 }), fake({ moveX: 1, moveY: -0.25 }))
    expect(m.get('moveX')).toBe(1)
    expect(m.get('moveY')).toBeCloseTo(-0.75, 5)
    expect(mergeInputs(fake({ moveX: -1 }), fake({ moveX: -1 })).get('moveX')).toBe(-1)
  })
  it('botones con OR', () => {
    const m = mergeInputs(fake({ action1: 1 }), fake({ steal: 1 }))
    expect(m.get('action1')).toBe(1)
    expect(m.get('steal')).toBe(1)
    expect(m.get('dribble')).toBe(0)
    expect(m.get('action2')).toBe(0)
  })
  it('aim y hasPointer son de a', () => {
    const m = mergeInputs(fake({ aimX: 7, aimY: 9 }, true), fake({ aimX: 1, aimY: 2 }, false))
    expect(m.get('aimX')).toBe(7)
    expect(m.get('aimY')).toBe(9)
    expect(m.hasPointer?.()).toBe(true)
  })
  it('destroy destruye ambas', () => {
    let n = 0
    const f = (): InputSource => ({ get: () => 0, destroy: () => { n++ } })
    mergeInputs(f(), f()).destroy()
    expect(n).toBe(2)
  })
})

describe('el pad no se mezcla con el ratón del contenedor', () => {
  it('pointerdown y pointerup de un toque en el pad no salen del pad', () => {
    const pad = mk()
    const seen: string[] = []
    const onDoc = (e: Event) => seen.push(e.type)
    document.addEventListener('pointerdown', onDoc)
    document.addEventListener('pointerup', onDoc)
    const btn = q(pad.el, '.ct-btn-action1')
    btn.dispatchEvent(ptr('pointerdown', 0, 0, 4))
    btn.dispatchEvent(ptr('pointerup', 0, 0, 4))
    const stick = q(pad.el, '.ct-stick')
    stick.dispatchEvent(ptr('pointerdown', 0, 0, 5))
    stick.dispatchEvent(ptr('pointerup', 0, 0, 5))
    document.removeEventListener('pointerdown', onDoc)
    document.removeEventListener('pointerup', onDoc)
    expect(seen).toEqual([])
  })

  it('soltar sobre el pad un clic empezado fuera sí llega al resto de la página', () => {
    const pad = mk()
    const seen: string[] = []
    const onDoc = (e: Event) => seen.push(e.type)
    document.addEventListener('pointerup', onDoc)
    q(pad.el, '.ct-btn-action1').dispatchEvent(ptr('pointerup', 0, 0, 9))
    document.removeEventListener('pointerup', onDoc)
    expect(seen).toEqual(['pointerup'])
  })
})

describe('joystick flotante', () => {
  it('la base aparece donde toca el dedo y vuelve a su sitio al soltar', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    const base = q(pad.el, '.ct-stick-base')
    expect(base.style.left).toBe('')
    stick.dispatchEvent(ptr('pointerdown', 80, 130))
    expect(base.style.left).toBe('80px')
    expect(base.style.top).toBe('130px')
    stick.dispatchEvent(ptr('pointermove', 80 + 48, 130))
    expect(pad.get('moveX')).toBe(1)
    stick.dispatchEvent(ptr('pointerup', 80 + 48, 130))
    expect(base.style.left).toBe('')
    expect(base.style.top).toBe('')
  })

  it('la zona del joystick está oculta al lector de pantalla (el teclado es la alternativa)', () => {
    const pad = mk()
    expect(q(pad.el, '.ct-stick').getAttribute('aria-hidden')).toBe('true')
  })
})

describe('marca de pulsado', () => {
  it('el joystick y cada botón llevan ct-pressed solo mientras se pulsan', () => {
    const pad = mk()
    const stick = q(pad.el, '.ct-stick')
    const btn = q(pad.el, '.ct-btn-steal')
    stick.dispatchEvent(ptr('pointerdown', 0, 0, 1))
    btn.dispatchEvent(ptr('pointerdown', 0, 0, 2))
    expect(stick.classList.contains('ct-pressed')).toBe(true)
    expect(btn.classList.contains('ct-pressed')).toBe(true)
    expect(q(pad.el, '.ct-btn-action1').classList.contains('ct-pressed')).toBe(false)
    stick.dispatchEvent(ptr('pointerup', 0, 0, 1))
    btn.dispatchEvent(ptr('pointercancel', 0, 0, 2))
    expect(stick.classList.contains('ct-pressed')).toBe(false)
    expect(btn.classList.contains('ct-pressed')).toBe(false)
  })
})

describe('apuntar arrastrando el botón principal', () => {
  const setup = () => {
    const pad = mk()
    return { pad, b: q(pad.el, '.ct-btn-action1') }
  }

  it('sin arrastrar, o arrastrando 14 px o menos, no hay dirección', () => {
    const { pad, b } = setup()
    expect(AIM_DRAG_MIN).toBe(14)
    expect(pad.aimDir()).toBeNull()
    b.dispatchEvent(ptr('pointerdown', 100, 100))
    expect(pad.aimDir()).toBeNull()
    b.dispatchEvent(ptr('pointermove', 114, 100))
    expect(pad.aimDir()).toBeNull()
  })

  it('más de 14 px fija la dirección unitaria y el botón sigue pulsado', () => {
    const { pad, b } = setup()
    b.dispatchEvent(ptr('pointerdown', 100, 100))
    b.dispatchEvent(ptr('pointermove', 130, 60))
    expect(pad.aimDir()!.x).toBeCloseTo(0.6, 6)
    expect(pad.aimDir()!.y).toBeCloseTo(-0.8, 6)
    expect(pad.get('action1')).toBe(1)
    b.dispatchEvent(ptr('pointermove', 102, 100))
    expect(pad.aimDir()).toBeNull()
  })

  it('al soltar la dirección aguanta lo justo para el chute y luego caduca', () => {
    const { pad, b } = setup()
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    b.dispatchEvent(ptr('pointerdown', 100, 100))
    b.dispatchEvent(ptr('pointermove', 100, 60))
    b.dispatchEvent(ptr('pointerup', 100, 60))
    expect(pad.get('action1')).toBe(0)
    now.mockReturnValue(1000 + AIM_HOLD_MS)
    expect(pad.aimDir()).toEqual({ x: 0, y: -1 })
    now.mockReturnValue(1001 + AIM_HOLD_MS)
    expect(pad.aimDir()).toBeNull()
    now.mockRestore()
  })

  it('una pulsación nueva empieza sin dirección; otro dedo y los otros botones no apuntan', () => {
    const { pad, b } = setup()
    b.dispatchEvent(ptr('pointerdown', 0, 0, 1))
    b.dispatchEvent(ptr('pointermove', 50, 0, 2))
    expect(pad.aimDir()).toBeNull()
    b.dispatchEvent(ptr('pointermove', 50, 0, 1))
    b.dispatchEvent(ptr('pointerup', 50, 0, 1))
    b.dispatchEvent(ptr('pointerdown', 0, 0, 3))
    expect(pad.aimDir()).toBeNull()
    b.dispatchEvent(ptr('pointerup', 0, 0, 3))
    const d = q(pad.el, '.ct-btn-dribble')
    d.dispatchEvent(ptr('pointerdown', 0, 0, 4))
    d.dispatchEvent(ptr('pointermove', 50, 0, 4))
    expect(pad.aimDir()).toBeNull()
  })

  it('destroy olvida la dirección', () => {
    const { pad, b } = setup()
    b.dispatchEvent(ptr('pointerdown', 0, 0))
    b.dispatchEvent(ptr('pointermove', 50, 0))
    pad.destroy()
    expect(pad.aimDir()).toBeNull()
  })
})
