import { describe, expect, it } from 'vitest'
import { createKeyboardMouseInput } from '../../src/input/keyboard-mouse'

const key = (type: string, code: string) => window.dispatchEvent(new KeyboardEvent(type, { code }))
const pointer = (target: EventTarget, type: string, init: PointerEventInit = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }))

describe('keyboard-mouse input', () => {
  it('teclas de movimiento', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    key('keydown', 'KeyD')
    expect(input.get('moveX')).toBe(1)
    key('keydown', 'KeyA')
    expect(input.get('moveX')).toBe(0)
    key('keyup', 'KeyD')
    expect(input.get('moveX')).toBe(-1)
    key('keyup', 'KeyA')
    expect(input.get('moveX')).toBe(0)
    key('keydown', 'ArrowUp')
    expect(input.get('moveY')).toBe(-1)
    key('keyup', 'ArrowUp')
    expect(input.get('moveY')).toBe(0)
    input.destroy()
  })
  it('acciones', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    key('keydown', 'Space'); expect(input.get('action1')).toBe(1)
    key('keyup', 'Space'); expect(input.get('action1')).toBe(0)
    key('keydown', 'KeyE'); expect(input.get('action2')).toBe(1)
    key('keydown', 'ShiftLeft'); expect(input.get('dribble')).toBe(1)
    key('keydown', 'KeyQ'); expect(input.get('steal')).toBe(1)
    input.destroy()
  })
  it('Shift NO activa steal (solo el fútbol lo hace en su módulo)', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    key('keydown', 'ShiftLeft')
    expect(input.get('dribble')).toBe(1)
    expect(input.get('steal')).toBe(0)
    key('keyup', 'ShiftLeft')
    input.destroy()
  })
  it('ratón: apuntado y botones', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const input = createKeyboardMouseInput(el)
    pointer(el, 'pointermove', { clientX: 50, clientY: 20, pointerType: 'mouse' })
    expect(input.get('aimX')).toBe(50)
    expect(input.get('aimY')).toBe(20)
    pointer(el, 'pointerdown', { button: 0, pointerType: 'mouse' })
    expect(input.get('action1')).toBe(1)
    pointer(el, 'pointerup', { button: 0, pointerType: 'mouse' })
    expect(input.get('action1')).toBe(0)
    pointer(el, 'pointerdown', { button: 2, pointerType: 'mouse' })
    expect(input.get('action2')).toBe(1)
    input.destroy()
  })
  it('dedo: tocar y arrastrar mueve el apuntado; levantar suelta el botón aunque sea fuera', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const input = createKeyboardMouseInput(el)
    pointer(el, 'pointerdown', { clientX: 30, clientY: 40, button: 0, pointerType: 'touch' })
    expect(input.get('aimX')).toBe(30)
    expect(input.get('aimY')).toBe(40)
    expect(input.get('action1')).toBe(1)
    pointer(el, 'pointermove', { clientX: 60, clientY: 90, pointerType: 'touch' })
    expect(input.get('aimX')).toBe(60)
    expect(input.get('aimY')).toBe(90)
    pointer(window, 'pointerup', { button: 0, pointerType: 'touch' })
    expect(input.get('action1')).toBe(0)
    pointer(el, 'pointerdown', { button: 0, pointerType: 'touch' })
    pointer(window, 'pointercancel', { button: 0, pointerType: 'touch' })
    expect(input.get('action1')).toBe(0)
    input.destroy()
  })
  it('hasPointer indica si ya ha llegado algún puntero', () => {
    const el = document.createElement('div')
    const input = createKeyboardMouseInput(el)
    expect(input.hasPointer?.()).toBe(false)
    pointer(el, 'pointermove', { clientX: 1, clientY: 1 })
    expect(input.hasPointer?.()).toBe(true)
    input.destroy()
    expect(input.hasPointer?.()).toBe(false)
  })
  it('destroy deja de escuchar', () => {
    const el = document.createElement('div')
    const input = createKeyboardMouseInput(el)
    input.destroy()
    key('keydown', 'KeyD')
    pointer(el, 'pointermove', { clientX: 70, clientY: 70 })
    expect(input.get('moveX')).toBe(0)
    expect(input.get('aimX')).toBe(0)
  })
})

describe('teclado con el foco en un control', () => {
  const press = (target: EventTarget, code: string, type = 'keydown') =>
    target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }))
  const make = (tag: string) => {
    const el = document.createElement(tag)
    if (tag === 'a') el.setAttribute('href', '#/menu')
    document.body.append(el)
    return el
  }

  it.each([
    ['button', 'Space'],
    ['button', 'Enter'],
    ['a', 'Enter'],
    ['input', 'Space'],
    ['input', 'KeyD'],
    ['textarea', 'Space'],
    ['select', 'ArrowUp'],
  ])('en un %s, %s no llega al juego', (tag, code) => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    const el = make(tag)
    press(el, code)
    expect([input.get('action1'), input.get('moveX'), input.get('moveY')]).toEqual([0, 0, 0])
    el.remove()
    input.destroy()
  })

  it('con el foco en un botón se sigue pudiendo mover', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    const el = make('button')
    press(el, 'KeyD')
    expect(input.get('moveX')).toBe(1)
    el.remove()
    input.destroy()
  })

  it('soltar la tecla sobre un botón no la deja pulsada', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    const el = make('button')
    press(document.body, 'Space')
    expect(input.get('action1')).toBe(1)
    press(el, 'Space', 'keyup')
    expect(input.get('action1')).toBe(0)
    el.remove()
    input.destroy()
  })

  it('pulsar un botón con el ratón no le da el foco ni se lo deja a otro', () => {
    const input = createKeyboardMouseInput(document.createElement('div'))
    const a = make('button')
    const b = make('button')
    b.append(document.createElement('span'))
    a.focus()
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    b.firstElementChild!.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(document.body)
    const onField = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    const field = make('input')
    field.dispatchEvent(onField)
    expect(onField.defaultPrevented).toBe(false)
    for (const el of [a, b, field]) el.remove()
    input.destroy()
    // Al soltar el juego, los botones vuelven a lo de siempre.
    const after = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    make('button').dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
    document.body.replaceChildren()
  })
})
