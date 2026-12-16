import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  incoming: null as null | ((list: unknown[]) => void),
  accept: vi.fn(),
  decline: vi.fn(async () => {}),
  presence: null as null | ((m: Record<string, string>) => void),
}))
vi.mock('../../src/core/presence', () => ({
  watchPresence: (cb: (m: Record<string, string>) => void) => {
    h.presence = cb
    return () => {}
  },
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
    h.presence = null
  })
  afterEach(() => vi.useRealTimers())

  it('no muestra los caducados y quita el aviso al caducar', () => {
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('old', -1000), challenge('new', 3000)])
    const toasts = host.querySelectorAll('.toast')
    expect(toasts).toHaveLength(1)
    expect(toasts[0].querySelector('.toast-title')!.textContent).toBe('RETO DE BEA · AJEDREZ')
    vi.advanceTimersByTime(3500)
    expect(host.querySelectorAll('.toast')).toHaveLength(0)
    t.destroy()
  })

  it('tiene estructura de marcador: título, VS y Aceptar con cuenta atrás mm:ss', () => {
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 24_000)])
    expect(host.querySelector('.toast-board .toast-title')!.textContent).toBe('RETO DE BEA · AJEDREZ')
    const vs = host.querySelector('.toast-vs')!.textContent!
    expect(vs).toContain('BEA')
    expect(vs).toContain('TÚ')
    expect(host.querySelector('.toast-accept')!.textContent).toBe('ACEPTAR · 00:24')
    vi.advanceTimersByTime(1000)
    expect(host.querySelector('.toast-accept')!.textContent).toBe('ACEPTAR · 00:23')
    t.destroy()
  })

  it('muestra en español el error de aceptar un reto con el rival ocupado', async () => {
    h.accept.mockRejectedValue(new Error('opponent-busy'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 20_000)])
    const accept = host.querySelector<HTMLButtonElement>('.toast-accept')!
    accept.click()
    await vi.waitFor(() => expect(host.querySelector('.toast-status')!.textContent).toBe('Uno de los dos ya está en una partida.'))
    t.destroy()
  })

  it('desactiva Aceptar si el retador se ha desconectado y lo reactiva si vuelve', () => {
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 20_000)])
    const accept = () => host.querySelector<HTMLButtonElement>('.toast-accept')!
    h.presence!({ a: 'online' }) // b sin conexiones: offline
    expect(accept().disabled).toBe(true)
    expect(host.querySelector('.toast-status')!.textContent).toBe('Tu rival se ha desconectado')
    h.presence!({ a: 'online', b: 'online' })
    expect(accept().disabled).toBe(false)
    expect(host.querySelector('.toast-status')!.textContent).toBe('')
    t.destroy()
  })

  it('al aceptar pasa la comprobación de presencia del retador a acceptChallenge', async () => {
    h.accept.mockResolvedValue('m1')
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 20_000)])
    h.presence!({ a: 'online', b: 'online' })
    ;host.querySelector<HTMLButtonElement>('.toast-accept')!.click()
    await vi.waitFor(() => expect(h.accept).toHaveBeenCalled())
    const [id, fb, opts] = h.accept.mock.calls[0]
    expect(id).toBe('c1')
    expect(fb).toBeUndefined()
    expect(opts.challengerOnline('b')).toBe(true)
    h.presence!({ a: 'online' })
    expect(opts.challengerOnline('b')).toBe(false)
    t.destroy()
  })

  it('si acceptChallenge responde challenger-offline lo explica en español', async () => {
    h.accept.mockRejectedValue(new Error('challenger-offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = mountChallengeToasts(host, 'a')
    h.incoming!([challenge('c1', 20_000)])
    h.presence!({ a: 'online', b: 'online' })
    ;host.querySelector<HTMLButtonElement>('.toast-accept')!.click()
    await vi.waitFor(() => expect(host.querySelector('.toast-status')!.textContent).toBe('Tu rival se ha desconectado.'))
    t.destroy()
  })
})
