import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stuck: null as null | ((l: unknown[]) => void),
  annul: vi.fn(async () => {}),
}))
vi.mock('../../src/core/admin', async () => {
  const real = await vi.importActual<typeof import('../../src/core/admin')>('../../src/core/admin')
  return {
    stuckMatches: real.stuckMatches,
    getAllowlist: vi.fn(async () => ({ emails: [], admins: [] })),
    saveAllowlist: vi.fn(),
    resetAvatar: vi.fn(),
    resolveDisputed: vi.fn(),
    annulMatch: h.annul,
    watchDisputed: () => () => {},
    watchStuckCandidates: (cb: (l: unknown[]) => void) => {
      h.stuck = cb
      return () => {}
    },
  }
})
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([
      { uid: 'a', name: 'Ana', avatar: null },
      { uid: 'b', name: 'Bea', avatar: null },
    ])
    return () => {}
  },
}))
vi.mock('../../src/ui/components/modal', () => ({ confirmDialog: vi.fn(async () => true) }))

import { render } from '../../src/ui/screens/admin'

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const match = (id: string, status: string, createdAgo: number, finishedAgo: number | null = null) => ({
  id, game: 'chess', players: ['a', 'b'], status, reports: {},
  createdAt: ts(Date.now() - createdAgo), finishedAt: finishedAgo === null ? null : ts(Date.now() - finishedAgo),
})

describe('admin: partidas atascadas', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.annul.mockClear()
  })
  afterEach(() => document.body.replaceChildren())

  it('lista las activas de hace más de 1 h y las terminadas sin aplicar, con Anular', async () => {
    const stop = render(host, { isAdmin: true })
    h.stuck!([match('nueva', 'active', 60_000), match('vieja', 'active', 2 * 3_600_000), match('fin', 'finished', 3_600_000, 600_000)])
    const items = [...host.querySelectorAll('.stuck [data-match]')].map((e) => (e as HTMLElement).dataset.match)
    expect(items).toEqual(['vieja', 'fin'])
    const btn = host.querySelector<HTMLButtonElement>('[data-match="fin"] button')!
    expect(btn.textContent).toBe('Anular')
    btn.click()
    await vi.waitFor(() => expect(h.annul).toHaveBeenCalledWith('fin'))
    stop()
  })

  it('sin atascadas lo dice', () => {
    const stop = render(host, { isAdmin: true })
    h.stuck!([match('nueva', 'active', 60_000)])
    expect(host.querySelector('.stuck')!.textContent).toBe('No hay partidas atascadas.')
    stop()
  })
})
