import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REACTIONS, type Reactions } from '../../src/core/reactions'
import { mountReactionsBar } from '../../src/ui/components/reactions-bar'

function setup() {
  const cbs = new Set<(f: 'me' | 'opponent', i: number) => void>()
  const reactions: Reactions = {
    send: vi.fn(() => true),
    on(cb) {
      cbs.add(cb)
      return () => cbs.delete(cb)
    },
  }
  const host = document.createElement('div')
  const me = document.createElement('div')
  const opp = document.createElement('div')
  document.body.append(host, me, opp)
  // jsdom no tiene layout: las tarjetas «se ven» salvo que el test diga lo contrario.
  for (const a of [me, opp]) a.getClientRects = () => [{}] as unknown as DOMRectList
  const un = mountReactionsBar({ host, reactions, anchors: { me, opp } })
  return { host, me, opp, reactions, un, emit: (f: 'me' | 'opponent', i: number) => cbs.forEach((c) => c(f, i)), count: () => cbs.size }
}

describe('mountReactionsBar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('😀 abre las 6 reacciones; elegir una envía y cierra', () => {
    const s = setup()
    const picker = s.host.querySelector<HTMLElement>('.reactions-picker')!
    expect(picker.hidden).toBe(true)
    s.host.querySelector<HTMLElement>('.reactions-toggle')!.click()
    expect(picker.hidden).toBe(false)
    expect(picker.querySelectorAll('.reaction-btn')).toHaveLength(6)
    picker.querySelectorAll<HTMLElement>('.reaction-btn')[3]!.click()
    expect(s.reactions.send).toHaveBeenCalledWith(3)
    expect(picker.hidden).toBe(true)
  })

  it('si la tarjeta no tiene caja (apaisado), la burbuja va a la fila VS con el nombre', () => {
    const cbs = new Set<(f: 'me' | 'opponent', i: number) => void>()
    const reactions: Reactions = { send: vi.fn(() => true), on: (cb) => (cbs.add(cb), () => cbs.delete(cb)) }
    const host = document.createElement('div')
    const me = document.createElement('div')
    const opp = document.createElement('div')
    document.body.append(host, me, opp)
    for (const a of [me, opp]) a.getClientRects = () => [] as unknown as DOMRectList
    mountReactionsBar({ host, reactions, anchors: { me, opp }, names: { me: 'Yo', opp: 'Ana' } })
    cbs.forEach((c) => c('opponent', 4))
    const b = host.querySelector('.reaction-bubble-fallback')
    expect(b?.textContent).toBe(`Ana ${REACTIONS[4]}`)
    expect(opp.querySelector('.reaction-bubble')).toBeNull()
    vi.advanceTimersByTime(1500)
    expect(host.querySelector('.reaction-bubble')).toBeNull()
  })

  it('mi burbuja sale junto a mi tarjeta y se quita a los 1,5 s', () => {
    const s = setup()
    s.emit('me', 1)
    expect(s.me.querySelector('.reaction-bubble')?.textContent).toBe(REACTIONS[1])
    vi.advanceTimersByTime(1499)
    expect(s.me.querySelector('.reaction-bubble')).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(s.me.querySelector('.reaction-bubble')).toBeNull()
  })

  it('la del rival sale junto a su tarjeta', () => {
    const s = setup()
    s.emit('opponent', 0)
    expect(s.opp.querySelector('.reaction-bubble')?.textContent).toBe(REACTIONS[0])
    expect(s.me.querySelector('.reaction-bubble')).toBeNull()
  })

  it('silenciar oculta las del rival, se guarda y no afecta a las mías', () => {
    const s = setup()
    s.host.querySelector<HTMLElement>('.reactions-mute')!.click()
    expect(localStorage.getItem('emoji-muted')).toBe('1')
    s.emit('opponent', 2)
    expect(s.opp.querySelector('.reaction-bubble')).toBeNull()
    s.emit('me', 2)
    expect(s.me.querySelector('.reaction-bubble')).not.toBeNull()
  })

  it('arranca silenciado si emoji-muted está guardado', () => {
    localStorage.setItem('emoji-muted', '1')
    const s = setup()
    s.emit('opponent', 2)
    expect(s.opp.querySelector('.reaction-bubble')).toBeNull()
  })

  it('las burbujas no capturan el puntero (CSS) y el desmontaje limpia todo', () => {
    const s = setup()
    s.emit('me', 1)
    s.un()
    expect(s.count()).toBe(0)
    expect(s.me.querySelector('.reaction-bubble')).toBeNull()
    expect(s.host.children).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('con movimiento reducido la burbuja no lleva animación', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const s = setup()
    s.emit('me', 1)
    expect(s.me.querySelector('.reaction-bubble-anim')).toBeNull()
    vi.unstubAllGlobals()
  })
})
