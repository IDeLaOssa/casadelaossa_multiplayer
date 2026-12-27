import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMatchMenu } from '../../../src/ui/components/match-menu'

describe('menú de partida', () => {
  let leave: HTMLButtonElement
  let menu: ReturnType<typeof createMatchMenu>
  const toggle = () => menu.el.querySelector<HTMLButtonElement>('.match-menu-btn')!
  const panel = () => menu.el.querySelector<HTMLElement>('.match-menu')!
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

  beforeEach(() => {
    leave = document.createElement('button')
    leave.textContent = 'Abandonar'
    menu = createMatchMenu({ title: 'Fútbol sala', leave })
    document.body.replaceChildren(menu.el)
  })
  afterEach(() => {
    menu.destroy()
    document.body.replaceChildren()
  })

  it('cerrado de entrada, con su etiqueta; dentro, el nombre del juego y «Abandonar»', () => {
    expect(toggle().getAttribute('aria-label')).toBe('Menú de la partida')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(panel().hidden).toBe(true)
    expect(panel().textContent).toContain('Fútbol sala')
    expect(panel().contains(leave)).toBe(true)
  })

  it('el botón abre y cierra', () => {
    toggle().click()
    expect(panel().hidden).toBe(false)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    toggle().click()
    expect(panel().hidden).toBe(true)
  })

  it('se cierra al tocar fuera (aunque el toque no propague) y no al tocar dentro', () => {
    const outside = document.createElement('div')
    outside.addEventListener('pointerdown', (e) => e.stopPropagation())
    document.body.append(outside)
    toggle().click()
    panel().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(panel().hidden).toBe(false)
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(panel().hidden).toBe(true)
  })

  it('se cierra con Escape', () => {
    toggle().click()
    escape()
    expect(panel().hidden).toBe(true)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('al pulsar «Abandonar» se cierra y el clic llega al botón', () => {
    const onLeave = vi.fn()
    leave.addEventListener('click', onLeave)
    toggle().click()
    leave.click()
    expect(onLeave).toHaveBeenCalledOnce()
    expect(panel().hidden).toBe(true)
  })

  it('destroy quita los escuchas del documento', () => {
    const spy = vi.spyOn(document, 'removeEventListener')
    menu.destroy()
    expect(spy.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['pointerdown', 'keydown']))
    spy.mockRestore()
  })
})
