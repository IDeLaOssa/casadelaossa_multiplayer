import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rt: vi.fn(() => ({ kind: 'realtime' })),
  fs: vi.fn(() => ({ kind: 'firestore' })),
}))
vi.mock('../../src/net/realtime-channel', () => ({ createRealtimeChannel: h.rt }))
vi.mock('../../src/net/firestore-channel', () => ({ createFirestoreChannel: h.fs }))

import { createMatchSession } from '../../src/core/session'

const user = (uid: string) => ({ uid, name: uid, avatar: null, ratings: {} }) as never
const match = { game: 'airhockey', players: ['a', 'b'], options: {} } as never
const input = { get: () => 0, destroy() {} }

describe('createMatchSession: elección de canal', () => {
  it("'realtime' usa el canal en tiempo real con el rival y el anfitrión", () => {
    const fb = {} as never
    const s = createMatchSession('m1', user('a'), user('b'), match, 'realtime', input, () => {}, fb)
    expect(s.net).toEqual({ kind: 'realtime' })
    expect(h.rt).toHaveBeenCalledWith({ matchId: 'm1', myUid: 'a', oppUid: 'b', isHost: true, fb })
    expect(h.fs).not.toHaveBeenCalled()
  })

  it("el invitado crea el canal con isHost false", () => {
    h.rt.mockClear()
    createMatchSession('m1', user('b'), user('a'), match, 'realtime', input, () => {})
    expect(h.rt).toHaveBeenCalledWith(expect.objectContaining({ myUid: 'b', oppUid: 'a', isHost: false }))
  })

  it("'turns' usa el canal de Firestore", () => {
    h.rt.mockClear()
    const s = createMatchSession('m1', user('a'), user('b'), match, 'turns', input, () => {})
    expect(s.net).toEqual({ kind: 'firestore' })
    expect(h.fs).toHaveBeenCalledTimes(1)
    expect(h.rt).not.toHaveBeenCalled()
  })
})
