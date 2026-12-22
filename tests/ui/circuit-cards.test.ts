import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameModule } from '../../src/core/contracts'

const h = vi.hoisted(() => ({
  send: vi.fn(),
  incoming: null as null | ((list: unknown[]) => void),
}))
vi.mock('../../src/core/challenges', () => ({
  CHALLENGE_TTL_MS: 30_000,
  sendChallenge: h.send,
  cancelChallenge: vi.fn(),
  getChallenge: vi.fn(),
  watchOutgoing: () => () => {},
  watchIncoming: (_u: string, cb: (l: unknown[]) => void) => {
    h.incoming = cb
    return () => {}
  },
  acceptChallenge: vi.fn(),
  declineChallenge: vi.fn(),
}))
vi.mock('../../src/core/presence', () => ({ watchPresence: () => () => {} }))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([{ uid: 'b', name: 'Beto', avatar: null }])
    return () => {}
  },
  ratingOf: () => ({ elo: 1200 }),
}))
vi.mock('../../src/games/registry', async () => {
  const { circuitOption } = await import('../../src/games/racing/preview')
  const { resolveCircuit } = await import('../../src/games/racing/tracks')
  const stub = (id: string, extra: Partial<GameModule>) => ({ id, name: id, mode: 'realtime', mount: () => ({ destroy() {} }), ...extra })
  const games = [
    stub('chess', {}),
    stub('futsal', { options: [{ key: 'keeper', label: 'Portero', choices: [{ value: 'bot', label: 'Bot' }, { value: 'none', label: 'Sin portero' }] }] }),
    stub('racing', {
      options: [circuitOption],
      resolveOptions: (o: Record<string, string>, matchId: string) => ({ ...o, circuit: resolveCircuit(o.circuit, matchId) }),
    }),
  ]
  return { games, getGame: (id: string) => games.find((g) => g.id === id) }
})

import { startChallengeFlow } from '../../src/ui/components/outgoing-challenge'
import { mountChallengeToasts } from '../../src/ui/components/challenge-toast'
import { showVs } from '../../src/ui/components/vs-screen'
import { resolveCircuit } from '../../src/games/racing/tracks'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
const ts = (ms: number) => ({ toMillis: () => ms })

describe('reto a carreras: tarjetas de circuito', () => {
  const flows: Array<() => void> = []
  beforeEach(() => {
    document.body.replaceChildren()
    h.send.mockReset().mockResolvedValue('c1')
  })
  afterEach(() => {
    for (const c of flows.splice(0)) c()
  })
  const open = () => flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Beto' } }))
  const pickGame = (id: string) => {
    const r = document.querySelector<HTMLInputElement>(`input[name="challenge-game"][value="${id}"]`)!
    r.checked = true
    r.dispatchEvent(new Event('change', { bubbles: true }))
  }

  it('6 tarjetas en orden, Indianápolis marcada; elegir Mónaco y enviar', async () => {
    open()
    pickGame('racing')
    const group = document.querySelector('.option-cards')!
    expect(group.getAttribute('role')).toBe('radiogroup')
    const names = [...group.querySelectorAll('.option-card-name')].map((e) => e.textContent)
    expect(names).toEqual(['Indianápolis', 'Mónaco', 'Amorebieta', 'Rovaniemi', 'GP Fernando Alonso', 'Al azar'])
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type=radio]')]
    expect(radios.map((r) => r.checked)).toEqual([true, false, false, false, false, false])
    radios[1]!.checked = true
    radios[1]!.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await flush()
    expect(h.send).toHaveBeenCalledWith('b', 'racing', { circuit: 'monaco' })
  })

  it('el fútbol sigue con su desplegable', () => {
    open()
    pickGame('futsal')
    expect(document.querySelector('.option-cards')).toBeNull()
    expect(document.querySelector('select[name="keeper"]')).not.toBeNull()
  })

  it('el aviso entrante muestra el circuito elegido o «Al azar»', () => {
    vi.useFakeTimers()
    const host = document.createElement('div')
    document.body.append(host)
    const t = mountChallengeToasts(host, 'a')
    const mk = (id: string, circuit: string) => ({ id, from: 'b', to: 'a', game: 'racing', options: { circuit }, status: 'pending', matchId: null, expiresAt: ts(Date.now() + 20_000) })
    h.incoming!([mk('x', 'random')])
    expect(host.querySelector('.toast-option')!.textContent).toContain('Al azar')
    expect(host.querySelector('.toast-option')!.textContent).toContain('?')
    h.incoming!([mk('y', 'monaco')])
    expect(host.querySelector('.toast-option')!.textContent).toContain('Mónaco')
    t.destroy()
    vi.useRealTimers()
  })

  it('el VS enseña el circuito real que sale de resolveCircuit', () => {
    vi.useFakeTimers()
    const host = document.createElement('div')
    const user = (uid: string, name: string) => ({ uid, name, avatar: null, ratings: {} }) as never
    const vs = showVs(host, { me: user('a', 'Ana'), opp: user('b', 'Beto'), game: 'racing', options: { circuit: resolveCircuit('random', 'm-42') } })
    const real = { indianapolis: 'Indianápolis', monaco: 'Mónaco', amorebieta: 'Amorebieta', rovaniemi: 'Rovaniemi', alonso: 'GP Fernando Alonso' }[resolveCircuit('random', 'm-42')]
    expect(host.querySelector('.vs-option')!.textContent).toContain(real)
    vs.cancel()
    vi.useRealTimers()
  })
})
