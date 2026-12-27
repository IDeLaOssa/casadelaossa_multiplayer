import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ next: null as null | ((s: unknown) => void), error: null as null | ((e: unknown) => void) }))
vi.mock('firebase/firestore', async () => ({
  ...(await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')),
  collection: () => ({}),
  where: () => ({}),
  query: () => ({}),
  onSnapshot: (_q: unknown, next: (s: unknown) => void, error: (e: unknown) => void) => {
    h.next = next
    h.error = error
    return () => {}
  },
}))

import { watchGroupActiveMatches } from '../../src/core/matches'

describe('partidas en marcha del grupo', () => {
  it('si la escucha falla, la lista se vacía', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const seen: number[] = []
    watchGroupActiveMatches((list) => seen.push(list.length), { db: {} } as never)
    h.next!({ docs: [{ id: 'm', data: () => ({ status: 'active' }) }] })
    h.error!({ code: 'permission-denied' })
    expect(seen).toEqual([1, 0])
  })
})
