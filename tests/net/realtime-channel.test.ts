import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRealtimeChannel } from '../../src/net/realtime-channel'
import type { PeerLink } from '../../src/net/webrtc'
import type { Relay } from '../../src/net/rtdb-relay'

function fakeRelay() {
  const cbs = new Set<(d: unknown) => void>()
  const relay = {
    send: vi.fn(),
    onMessage: (cb: (d: unknown) => void) => (cbs.add(cb), () => cbs.delete(cb)),
    close: vi.fn(() => Promise.resolve()),
  }
  return { relay: relay as Relay & typeof relay, emit: (d: unknown) => cbs.forEach((c) => c(d)) }
}

function fakeLink() {
  const msg = new Set<(d: unknown) => void>()
  const open = new Set<() => void>()
  const close = new Set<() => void>()
  let isOpen = false
  const link = {
    isOpen: () => isOpen,
    onOpen: (cb: () => void) => (open.add(cb), () => open.delete(cb)),
    onClose: (cb: () => void) => (close.add(cb), () => close.delete(cb)),
    onMessage: (cb: (d: unknown) => void) => (msg.add(cb), () => msg.delete(cb)),
    send: vi.fn(),
    route: vi.fn((): 'direct' | 'turn' | null => 'turn'),
    close: vi.fn(),
  }
  return {
    link: link as PeerLink & typeof link,
    emit: (d: unknown) => msg.forEach((c) => c(d)),
    doOpen: () => ((isOpen = true), open.forEach((c) => c())),
    doClose: () => ((isOpen = false), close.forEach((c) => c())),
  }
}

function make() {
  const r = fakeRelay()
  const w = fakeLink()
  const createRelay = vi.fn(() => r.relay)
  const createWebRtc = vi.fn(() => w.link)
  const ch = createRealtimeChannel({
    matchId: 'm1',
    myUid: 'a',
    oppUid: 'b',
    isHost: true,
    fb: {} as never,
    deps: { relay: createRelay as never, webrtc: createWebRtc as never },
  })
  return { r, w, ch, createRelay, createWebRtc }
}

afterEach(() => {
  vi.unstubAllEnvs()
  localStorage.clear()
})

describe('createRealtimeChannel', () => {
  it('antes de abrir envía por el relé; tras abrir, por WebRTC', () => {
    const { r, w, ch } = make()
    expect(ch.transport!()).toBe('relay')
    ch.send({ n: 1 })
    expect(r.relay.send).toHaveBeenCalledWith({ n: 1 })
    expect(w.link.send).not.toHaveBeenCalled()
    w.doOpen()
    expect(ch.transport!()).toBe('p2p')
    ch.send({ n: 2 })
    expect(w.link.send).toHaveBeenCalledWith({ n: 2 })
    expect(r.relay.send).toHaveBeenCalledTimes(1)
  })

  it('si WebRTC se cae vuelve a enviar por el relé', () => {
    const { r, w, ch } = make()
    w.doOpen()
    w.doClose()
    expect(ch.transport!()).toBe('relay')
    ch.send({ n: 3 })
    expect(r.relay.send).toHaveBeenCalledWith({ n: 3 })
    expect(w.link.send).not.toHaveBeenCalled()
  })

  it('entrega los mensajes de ambos transportes como opponent', () => {
    const { r, w, ch } = make()
    const got: [unknown, string][] = []
    ch.onMessage((d, from) => got.push([d, from]))
    r.emit('x')
    w.emit('y')
    expect(got).toEqual([['x', 'opponent'], ['y', 'opponent']])
  })

  it('onMessage devuelve una función que cancela la suscripción', () => {
    const { r, ch } = make()
    const cb = vi.fn()
    const off = ch.onMessage(cb)
    off()
    r.emit('x')
    expect(cb).not.toHaveBeenCalled()
  })

  it('history resuelve vacío', async () => {
    expect(await make().ch.history()).toEqual([])
  })

  it('close cierra los dos transportes y send posterior no llega a ninguno', () => {
    const { r, w, ch } = make()
    const cb = vi.fn()
    ch.onMessage(cb)
    w.doOpen()
    ch.close()
    expect(r.relay.close).toHaveBeenCalledTimes(1)
    expect(w.link.close).toHaveBeenCalledTimes(1)
    ch.send({ n: 9 })
    expect(r.relay.send).not.toHaveBeenCalled()
    expect(w.link.send).not.toHaveBeenCalled()
    r.emit('late')
    w.emit('late')
    expect(cb).not.toHaveBeenCalled()
    ch.close()
    expect(r.relay.close).toHaveBeenCalledTimes(1)
  })

  it('close no lanza si el relé falla al cerrar', async () => {
    const { r, ch } = make()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    r.relay.close.mockRejectedValueOnce(new Error('boom'))
    expect(() => ch.close()).not.toThrow()
    await Promise.resolve()
    await Promise.resolve()
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('con net-force-relay en modo emuladores no crea WebRTC', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'true')
    localStorage.setItem('net-force-relay', '1')
    const { ch, createWebRtc, r } = make()
    expect(createWebRtc).not.toHaveBeenCalled()
    ch.send(1)
    expect(r.relay.send).toHaveBeenCalledWith(1)
    expect(ch.transport!()).toBe('relay')
    expect(() => ch.close()).not.toThrow()
  })

  it('la marca se ignora fuera del modo emuladores', () => {
    vi.stubEnv('VITE_USE_EMULATORS', 'false')
    localStorage.setItem('net-force-relay', '1')
    expect(make().createWebRtc).toHaveBeenCalledTimes(1)
  })
})

describe('createRealtimeChannel: ruta', () => {
  it('expone la ruta del enlace solo mientras está abierto', () => {
    const { ch, w } = make()
    expect(ch.route?.()).toBeNull()
    w.doOpen()
    expect(ch.route?.()).toBe('turn')
    w.doClose()
    expect(ch.route?.()).toBeNull()
  })
})
