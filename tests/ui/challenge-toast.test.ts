import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  incoming: null as null | ((list: unknown[]) => void),
  accept: vi.fn(),
  decline: vi.fn(async () => {}),
}))
vi.mock('../../src/core/challenges', () => ({
  watchIncoming: (_uid: string, cb: (l: unknown[]) => void) => {
    h.incoming = cb
    return () => {}
  },
  acceptChallenge: h.accept,
  declineChallenge: h.decline,
}))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([{ uid: 'b', name: 'Bea', avatar: null }])
    return () => {}
  },
}))

import { mountChallengeToasts } from '../../src/ui/components/challenge-toast'

const ts = (ms: number) => ({ toMillis: () => ms })
const challenge = (id: string, expiresIn: number) => ({
  id, from: 'b', to: 'a', game: 'chess', options: {}, status: 'pending', matchId: null, expiresAt: ts(Date.now() + expiresIn),
})

describe('avisos de retos', () => {
  let host: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.accept.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('no muestra los caducados y quita el aviso al caducar', () => {
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('old', -1000), challenge('new', 3000)])
    const toasts = host.querySelectorAll('.toast')
    expect(toasts).toHaveLength(1)
    expect(toasts[0].textContent).toContain('Bea te reta a Ajedrez')
    vi.advanceTimersByTime(3500)
    expect(host.querySelectorAll('.toast')).toHaveLength(0)
    t.destroy()
  })

  it('muestra en español el error de aceptar un reto con el rival ocupado', async () => {
    h.accept.mockRejectedValue(new Error('opponent-busy'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 20_000)])
    const accept = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Aceptar')!
    accept.click()
    await vi.waitFor(() => expect(host.querySelector('.toast-status')!.textContent).toBe('Uno de los dos ya está en una partida.'))
    t.destroy()
  })
})
