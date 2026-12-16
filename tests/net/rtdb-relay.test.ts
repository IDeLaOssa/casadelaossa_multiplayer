import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ChildCb = (snap: { val: () => unknown }) => void
const h = vi.hoisted(() => ({
  pushed: [] as { path: string; value: unknown; key: string }[],
  removed: [] as string[],
  subs: new Map<string, { cb: unknown; unsub: ReturnType<typeof vi.fn> }>(),
  n: 0,
}))

vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path: string) => ({ path }),
  push: (r: { path: string }, value: unknown) => {
    const key = `k${++h.n}`
    h.pushed.push({ path: r.path, value, key })
    return { key }
  },
  remove: (r: { path: string }) => {
    h.removed.push(r.path)
    return Promise.resolve()
  },
  onChildAdded: (r: { path: string }, cb: unknown) => {
    const unsub = vi.fn()
    h.subs.set(r.path, { cb, unsub })
    return unsub
  },
}))

import { createRelay } from '../../src/net/rtdb-relay'

const fb = { rtdb: {} } as never
const emit = (path: string, v: unknown) => (h.subs.get(path)!.cb as ChildCb)({ val: () => v })

beforeEach(() => {
  vi.useFakeTimers()
  h.pushed.length = 0
  h.removed.length = 0
  h.subs.clear()
  h.n = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createRelay', () => {
  it('send empuja { d } serializado bajo rtc/m1/me/relay', () => {
    const r = createRelay('m1', 'me', 'op', fb)
    r.send({ a: 1 })
    expect(h.pushed).toEqual([{ path: 'rtc/m1/me/relay', value: { d: '{"a":1}' }, key: 'k1' }])
  })

  it('entrega al oyente lo que escribe el rival', () => {
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    emit('rtc/m1/op/relay', { d: '{"b":2}' })
    expect(cb).toHaveBeenCalledWith({ b: 2 })
  })

  it('ignora un mensaje corrupto y lo registra', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    expect(() => emit('rtc/m1/op/relay', { d: '{no json' })).not.toThrow()
    expect(cb).not.toHaveBeenCalled()
    expect(err).toHaveBeenCalled()
  })

  it('poda sus propias entradas de más de 3000 ms', () => {
    const r = createRelay('m1', 'me', 'op', fb)
    r.send(1)
    vi.advanceTimersByTime(2000)
    r.send(2)
    vi.advanceTimersByTime(1500) // t=3500: la primera tiene 3500 ms, la segunda 1500
    expect(h.removed).toEqual(['rtc/m1/me/relay/k1'])
  })

  it('close desuscribe, borra el nodo propio y send deja de empujar', async () => {
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    await r.close()
    expect(h.subs.get('rtc/m1/op/relay')!.unsub).toHaveBeenCalled()
    expect(h.removed).toContain('rtc/m1/me')
    r.send({ a: 1 })
    expect(h.pushed).toHaveLength(0)
    emit('rtc/m1/op/relay', { d: '1' })
    expect(cb).not.toHaveBeenCalled()
    // sin temporizadores pendientes
    expect(vi.getTimerCount()).toBe(0)
  })
})
