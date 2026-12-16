import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Timestamp } from 'firebase/firestore'
import type { MatchWithId } from '../../src/core/matches'
import type { UserDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  recent: null as null | ((list: unknown[]) => void),
  users: null as null | ((list: unknown[]) => void),
  sinceMs: 0,
  unRecent: vi.fn(),
  unUsers: vi.fn(),
  reduced: false,
}))
vi.mock('../../src/core/matches', () => ({
  watchRecentMatches: (sinceMs: number, cb: (l: unknown[]) => void) => {
    h.sinceMs = sinceMs
    h.recent = cb
    return h.unRecent
  },
}))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    h.users = cb
    return h.unUsers
  },
}))
vi.mock('../../src/ui/motion', () => ({ prefersReducedMotion: () => h.reduced }))

import { mountTicker } from '../../src/ui/components/ticker'
import { tickerItems } from '../../src/ui/stats'

const ts = (n: number) => ({ toMillis: () => n }) as unknown as Timestamp
const u = (uid: string, name: string) => ({ uid, name }) as unknown as UserDoc
const win = (id: string, w: string, l: string, d: number, at: number): MatchWithId =>
  ({
    id,
    game: 'chess',
    players: [w, l],
    status: 'applied',
    reports: { [w]: { winner: w, reason: 'normal' }, [l]: { winner: w, reason: 'normal' } },
    eloDelta: { [w]: d, [l]: -d },
    finishedAt: ts(at),
  }) as unknown as MatchWithId

const users = [u('ana', 'Ana'), u('luis', 'Luis')]
const matches = [win('m1', 'ana', 'luis', 18, 2000), win('m2', 'luis', 'ana', 12, 1000)]
const expected = tickerItems(matches, new Map(users.map((x) => [x.uid, x.name])))

describe('mountTicker', () => {
  let host: HTMLDivElement
  beforeEach(() => {
    h.recent = null
    h.users = null
    h.unRecent.mockReset()
    h.unUsers.mockReset()
    h.reduced = false
    host = document.createElement('div')
    document.body.replaceChildren(host)
  })

  it('lee las partidas de los últimos 7 días', () => {
    const before = Date.now()
    mountTicker(host)
    expect(h.sinceMs).toBeGreaterThanOrEqual(before - 7 * 86_400_000)
    expect(h.sinceMs).toBeLessThanOrEqual(Date.now() - 7 * 86_400_000)
  })

  it('muestra los textos de tickerItems, duplicados para el bucle', () => {
    mountTicker(host)
    h.users!(users)
    h.recent!(matches)
    const ticker = host.querySelector<HTMLElement>('.ticker')!
    expect(ticker.hidden).toBe(false)
    const texts = [...ticker.querySelectorAll('.ticker-item')].map((e) => e.textContent)
    expect(expected.length).toBeGreaterThan(0)
    expect(texts).toEqual([...expected, ...expected])
    expect(texts[0]).toBe('ANA GANA A LUIS · AJEDREZ · +18')
  })

  it('sin elementos queda oculto', () => {
    mountTicker(host)
    const ticker = host.querySelector<HTMLElement>('.ticker')!
    expect(ticker.hidden).toBe(true)
    h.users!(users)
    h.recent!([])
    expect(ticker.hidden).toBe(true)
    expect(ticker.querySelectorAll('.ticker-item')).toHaveLength(0)
  })

  it('con movimiento reducido muestra solo el primer elemento, sin animar', () => {
    h.reduced = true
    mountTicker(host)
    h.users!(users)
    h.recent!(matches)
    const ticker = host.querySelector<HTMLElement>('.ticker')!
    const items = [...ticker.querySelectorAll('.ticker-item')]
    expect(items.map((e) => e.textContent)).toEqual([expected[0]])
    expect(ticker.classList.contains('is-static')).toBe(true)
  })

  it('la limpieza se da de baja y quita el rótulo', () => {
    const stop = mountTicker(host)
    stop()
    expect(h.unRecent).toHaveBeenCalledTimes(1)
    expect(h.unUsers).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.ticker')).toBeNull()
  })
})
