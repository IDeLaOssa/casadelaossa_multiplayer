import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ChildCb = (snap: { val: () => unknown }) => void
const h = vi.hoisted(() => ({
  pushed: [] as { path: string; value: unknown; key: string }[],
  removed: [] as string[],
  updates: [] as { path: string; value: Record<string, unknown> }[],
  failUpdate: { current: false },
  connected: null as null | ((snap: { val: () => unknown }) => void),
  connectedUnsub: vi.fn(),
  failRemove: new Set<string>(),
  cancelled: [] as string[],
  disconnects: [] as string[],
  subs: new Map<string, { cb: unknown; unsub: ReturnType<typeof vi.fn>; startAfter?: string }>(),
  onChildAdded: vi.fn(),
  getResult: { current: null as unknown as () => Promise<unknown> },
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
    return h.failRemove.has(r.path) ? Promise.reject(new Error('x')) : Promise.resolve()
  },
  update: (r: { path: string }, value: Record<string, unknown>) => {
    h.updates.push({ path: r.path, value })
    return h.failUpdate.current ? Promise.reject(new Error('x')) : Promise.resolve()
  },
  onValue: (r: { path: string }, cb: (snap: { val: () => unknown }) => void) => {
    if (r.path === '.info/connected') h.connected = cb
    return h.connectedUnsub
  },
  get: () => h.getResult.current(),
  orderByKey: () => ({ orderByKey: true }),
  startAfter: (k: string) => ({ startAfter: k }),
  query: (r: { path: string }, ...c: { startAfter?: string }[]) => ({
    path: r.path,
    startAfter: c.find((x) => x.startAfter !== undefined)?.startAfter,
  }),
  onDisconnect: (r: { path: string }) => ({
    remove: () => (h.disconnects.push(r.path), Promise.resolve()),
    cancel: () => (h.cancelled.push(r.path), Promise.resolve()),
  }),
  onChildAdded: (q: { path: string; startAfter?: string }, cb: unknown) => {
    h.onChildAdded()
    const unsub = vi.fn()
    h.subs.set(q.path, { cb, unsub, startAfter: q.startAfter })
    return unsub
  },
}))

import { createRelay } from '../../src/net/rtdb-relay'

const fb = { rtdb: {} } as never
const OPP = 'rtc/m1/op/relay'
const emit = (path: string, v: unknown) => (h.subs.get(path)!.cb as ChildCb)({ val: () => v })
const snapOf = (val: Record<string, unknown> | null) => ({ exists: () => val !== null, val: () => val })
const connect = (v: boolean) => h.connected!({ val: () => v })
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  h.pushed.length = 0
  h.removed.length = 0
  h.updates.length = 0
  h.failUpdate.current = false
  h.connected = null
  h.connectedUnsub.mockClear()
  h.failRemove.clear()
  h.cancelled.length = 0
  h.disconnects.length = 0
  h.subs.clear()
  h.onChildAdded.mockClear()
  h.getResult.current = () => Promise.resolve(snapOf(null))
  h.n = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createRelay', () => {
  it('al crear limpia solo su relé', async () => {
    createRelay('m1', 'me', 'op', fb)
    await flush()
    expect(h.removed).toEqual(['rtc/m1/me/relay'])
  })

  it('onDisconnect borra solo relay e ice (no offer ni answer) y se registra en cada reconexión', async () => {
    createRelay('m1', 'me', 'op', fb)
    await flush()
    expect(h.disconnects).toEqual([])
    connect(true)
    expect(h.disconnects).toEqual(['rtc/m1/me/relay', 'rtc/m1/me/ice'])
    connect(false)
    expect(h.disconnects).toHaveLength(2)
    connect(true)
    expect(h.disconnects).toEqual(['rtc/m1/me/relay', 'rtc/m1/me/ice', 'rtc/m1/me/relay', 'rtc/m1/me/ice'])
  })

  it('send empuja { d } serializado bajo rtc/m1/me/relay', async () => {
    const r = createRelay('m1', 'me', 'op', fb)
    await flush()
    r.send({ a: 1 })
    expect(h.pushed).toEqual([{ path: 'rtc/m1/me/relay', value: { d: '{"a":1}' }, key: 'k1' }])
  })

  it('entrega al oyente lo que escribe el rival', async () => {
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    await flush()
    emit(OPP, { d: '{"b":2}' })
    expect(cb).toHaveBeenCalledWith({ b: 2 })
  })

  it('no entrega los mensajes anteriores a la suscripción pero sí los nuevos', async () => {
    h.getResult.current = () => Promise.resolve(snapOf({ a1: { d: '1' }, b2: { d: '2' } }))
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    await flush()
    expect(h.subs.get(OPP)!.startAfter).toBe('b2')
    emit(OPP, { d: '{"n":1}' })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledWith({ n: 1 })
  })

  it('close antes de que resuelva el get no crea el listener', async () => {
    let resolve!: (v: unknown) => void
    h.getResult.current = () => new Promise((r) => (resolve = r))
    const r = createRelay('m1', 'me', 'op', fb)
    await r.close()
    resolve(snapOf(null))
    await flush()
    expect(h.onChildAdded).not.toHaveBeenCalled()
  })

  it('ignora un mensaje corrupto y lo registra', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    await flush()
    expect(() => emit(OPP, { d: '{no json' })).not.toThrow()
    expect(cb).not.toHaveBeenCalled()
    expect(err).toHaveBeenCalled()
  })

  it('poda sus propias entradas de más de 3000 ms en un solo update con nulls', async () => {
    const r = createRelay('m1', 'me', 'op', fb)
    await flush()
    r.send(1)
    r.send(2)
    vi.advanceTimersByTime(2000)
    r.send(3)
    vi.advanceTimersByTime(1500) // t=3500: k1 y k2 tienen 3500 ms, k3 1500
    expect(h.updates).toEqual([{ path: 'rtc/m1/me/relay', value: { k1: null, k2: null } }])
    vi.advanceTimersByTime(2000)
    expect(h.updates[1]).toEqual({ path: 'rtc/m1/me/relay', value: { k3: null } })
  })

  it('si falla el update de la poda, las claves vuelven a la cola', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = createRelay('m1', 'me', 'op', fb)
    await flush()
    r.send(1)
    r.send(2)
    h.failUpdate.current = true
    vi.advanceTimersByTime(3500)
    await flush()
    h.failUpdate.current = false
    vi.advanceTimersByTime(500)
    expect(h.updates).toHaveLength(2)
    expect(h.updates[1].value).toEqual({ k1: null, k2: null })
  })

  it('close desuscribe, borra el nodo propio, cancela onDisconnect y send deja de empujar', async () => {
    const r = createRelay('m1', 'me', 'op', fb)
    const cb = vi.fn()
    r.onMessage(cb)
    await flush()
    connect(true)
    await r.close()
    expect(h.subs.get(OPP)!.unsub).toHaveBeenCalled()
    expect(h.connectedUnsub).toHaveBeenCalled()
    expect(h.removed).toContain('rtc/m1/me')
    expect(h.cancelled.sort()).toEqual(['rtc/m1/me/ice', 'rtc/m1/me/relay'])
    r.send({ a: 1 })
    expect(h.pushed).toHaveLength(0)
    emit(OPP, { d: '1' })
    expect(cb).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
