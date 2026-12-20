import { describe, expect, it, vi } from 'vitest'
import type { NetChannel } from '../../src/core/contracts'
import { isReactionMsg, REACTIONS, wrapWithReactions } from '../../src/core/reactions'

function fakeNet() {
  const cbs = new Set<(d: unknown, from: 'me' | 'opponent') => void>()
  const net: NetChannel = {
    send: vi.fn(),
    onMessage(cb) {
      cbs.add(cb)
      return () => cbs.delete(cb)
    },
    history: () => Promise.resolve([{ t: 'x' }]),
    transport: () => 'p2p',
    route: () => 'direct',
    close: vi.fn(),
  }
  return { net, emit: (d: unknown, from: 'me' | 'opponent' = 'opponent') => [...cbs].forEach((c) => c(d, from)), count: () => cbs.size }
}

describe('isReactionMsg', () => {
  it('acepta solo t emo con e entero 0..5', () => {
    expect(isReactionMsg({ t: 'emo', e: 0 })).toBe(true)
    expect(isReactionMsg({ t: 'emo', e: 5 })).toBe(true)
    for (const bad of [{ t: 'emo', e: 6 }, { t: 'emo', e: -1 }, { t: 'emo', e: 1.5 }, { t: 'emo', e: '1' }, { t: 'emo' }, { t: 'st' }, null, 'emo', 3])
      expect(isReactionMsg(bad)).toBe(false)
  })
})

describe('wrapWithReactions', () => {
  it('entrega al juego lo que no es emo', () => {
    const f = fakeNet()
    const { net } = wrapWithReactions(f.net)
    const game = vi.fn()
    net.onMessage(game)
    f.emit({ t: 'st', seq: 1 })
    expect(game).toHaveBeenCalledWith({ t: 'st', seq: 1 }, 'opponent')
  })

  it('un emo del rival va a reactions.on y no al juego', () => {
    const f = fakeNet()
    const { net, reactions } = wrapWithReactions(f.net)
    const game = vi.fn()
    const emo = vi.fn()
    net.onMessage(game)
    reactions.on(emo)
    f.emit({ t: 'emo', e: 2 })
    expect(emo).toHaveBeenCalledWith('opponent', 2)
    expect(game).not.toHaveBeenCalled()
  })

  it('un emo mal formado no llega a ninguno', () => {
    const f = fakeNet()
    const { net, reactions } = wrapWithReactions(f.net)
    const game = vi.fn()
    const emo = vi.fn()
    net.onMessage(game)
    reactions.on(emo)
    f.emit({ t: 'emo', e: 9 })
    f.emit({ t: 'emo', e: 0.5 })
    f.emit({ t: 'emo' })
    expect(emo).not.toHaveBeenCalled()
    expect(game).not.toHaveBeenCalled()
  })

  it('send limita a uno cada 2000 ms y avisa de lo mío una vez', () => {
    const f = fakeNet()
    let t = 10_000
    const { reactions } = wrapWithReactions(f.net, () => t)
    const emo = vi.fn()
    reactions.on(emo)
    expect(reactions.send(1)).toBe(true)
    t += 500
    expect(reactions.send(2)).toBe(false)
    expect(f.net.send).toHaveBeenCalledTimes(1)
    expect(f.net.send).toHaveBeenCalledWith({ t: 'emo', e: 1 })
    t += 1500
    expect(reactions.send(2)).toBe(true)
    expect(emo.mock.calls).toEqual([['me', 1], ['me', 2]])
  })

  it('send rechaza índices fuera de rango sin enviar', () => {
    const f = fakeNet()
    const { reactions } = wrapWithReactions(f.net, () => 0)
    expect(reactions.send(6)).toBe(false)
    expect(reactions.send(-1)).toBe(false)
    expect(f.net.send).not.toHaveBeenCalled()
  })

  it('si el canal devuelve mis propios emo (from me) no se duplica la burbuja', () => {
    const f = fakeNet()
    const { reactions } = wrapWithReactions(f.net, () => 5000)
    const emo = vi.fn()
    reactions.on(emo)
    reactions.send(3)
    f.emit({ t: 'emo', e: 3 }, 'me')
    expect(emo).toHaveBeenCalledTimes(1)
  })

  it('tres emojis del rival en 1 s: solo el primero', () => {
    const f = fakeNet()
    let t = 0
    const { reactions } = wrapWithReactions(f.net, () => t)
    const emo = vi.fn()
    reactions.on(emo)
    f.emit({ t: 'emo', e: 0 })
    t = 400
    f.emit({ t: 'emo', e: 1 })
    t = 900
    f.emit({ t: 'emo', e: 2 })
    expect(emo.mock.calls).toEqual([['opponent', 0]])
    t = 2500
    f.emit({ t: 'emo', e: 3 })
    expect(emo).toHaveBeenCalledTimes(2)
  })

  it('conserva history, transport, route y close; close suelta el oyente', () => {
    const f = fakeNet()
    const { net, reactions } = wrapWithReactions(f.net)
    net.onMessage(() => {})
    reactions.on(() => {})
    expect(net.transport?.()).toBe('p2p')
    expect(net.route?.()).toBe('direct')
    return net.history().then((h) => {
      expect(h).toEqual([{ t: 'x' }])
      net.send({ t: 'st' })
      expect(f.net.send).toHaveBeenCalledWith({ t: 'st' })
      net.close()
      expect(f.net.close).toHaveBeenCalled()
      expect(f.count()).toBe(0)
    })
  })

  it('no define transport/route si el canal no los tiene', () => {
    const f = fakeNet()
    delete f.net.transport
    delete f.net.route
    const { net } = wrapWithReactions(f.net)
    expect(net.transport).toBeUndefined()
    expect(net.route).toBeUndefined()
  })
})

describe('protocolos de los juegos', () => {
  it("ninguno usa el tipo 'emo'", () => {
    const files = import.meta.glob('../../src/games/*/protocol.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    const entries = Object.entries(files)
    expect(entries.length).toBeGreaterThanOrEqual(4)
    for (const [path, src] of entries) expect(src, path).not.toMatch(/['"]emo['"]/)
  })

  it('hay 6 reacciones', () => expect(REACTIONS).toHaveLength(6))
})
