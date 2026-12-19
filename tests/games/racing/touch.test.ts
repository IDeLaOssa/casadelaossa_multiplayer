// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createInputReader } from '../../../src/games/racing/input'
import { createRacePad } from '../../../src/games/racing/touch'

function ptr(type: string, id = 1): PointerEvent {
  return new PointerEvent(type, { pointerId: id, bubbles: true, cancelable: true })
}

let pads: { destroy(): void }[] = []
function mk() {
  const pad = createRacePad()
  pads.push(pad)
  document.body.appendChild(pad.el)
  const btn = (label: string) =>
    [...pad.el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label)!
  return { pad, btn }
}
afterEach(() => {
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
