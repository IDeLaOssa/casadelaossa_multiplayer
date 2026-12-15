import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionState } from '../../src/core/auth'

const h = vi.hoisted(() => ({
  listeners: [] as Array<(s: SessionState) => void>,
  unwatch: vi.fn(),
  ensureUserDoc: vi.fn(),
  startPresence: vi.fn(),
  stopPresence: vi.fn(),
  signOutUser: vi.fn(),
  active: [] as Array<(list: Array<{ id: string }>) => void>,
}))

vi.mock('../../src/core/auth', () => ({
  watchSession: (cb: (s: SessionState) => void) => {
    h.listeners.push(cb)
    return h.unwatch
  },
  signOutUser: h.signOutUser,
  signInWithGoogle: vi.fn(),
}))
vi.mock('../../src/core/users', () => ({
  ensureUserDoc: h.ensureUserDoc,
  saveAvatar: vi.fn(),
  watchUsers: vi.fn(() => () => {}),
  ratingOf: vi.fn(() => ({ elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 })),
  rankings: vi.fn(() => []),
}))
vi.mock('../../src/core/presence', () => ({
  startPresence: h.startPresence,
  watchPresence: vi.fn(() => () => {}),
  setPlaying: vi.fn(async () => {}),
}))
vi.mock('../../src/core/challenges', () => ({
  CHALLENGE_TTL_MS: 30_000,
  watchIncoming: vi.fn(() => () => {}),
  watchOutgoing: vi.fn(() => () => {}),
  sendChallenge: vi.fn(),
  acceptChallenge: vi.fn(),
  declineChallenge: vi.fn(),
  cancelChallenge: vi.fn(),
}))
vi.mock('../../src/core/matches', () => ({
  concedePendingAbandons: vi.fn(async () => {}),
  resumeActiveMatch: vi.fn(async () => null),
  watchMatch: vi.fn(() => () => {}),
  claimAbandon: vi.fn(),
  listMatchesOf: vi.fn(async () => []),
  watchActiveMatches: (_uid: string, cb: (l: Array<{ id: string }>) => void) => {
    h.active.push(cb)
    return () => {
      const i = h.active.indexOf(cb)
      if (i >= 0) h.active.splice(i, 1)
    }
  },
}))

import { startApp } from '../../src/ui/app'

const ready: SessionState = { status: 'ready', uid: 'u1', isAdmin: false, name: 'Ana', photoURL: null }
const emit = (s: SessionState): void => h.listeners[h.listeners.length - 1](s)
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const avatar = { skin: 0, hair: 0, hairColor: '#1f1a17', shirt: '#e63946', shorts: '#f4f1e8', number: 7, shoes: 0 }

describe('startApp', () => {
  let root: HTMLDivElement
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    h.listeners.length = 0
    h.active.length = 0
    h.unwatch.mockReset()
    h.ensureUserDoc.mockReset()
    h.startPresence.mockReset().mockReturnValue(h.stopPresence)
    h.stopPresence.mockReset()
    h.signOutUser.mockReset()
    window.location.hash = ''
    root = document.createElement('div')
    document.body.replaceChildren(root)
  })

  it('usa el nombre y la foto de la sesión para el perfil', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit(ready)
    await flush()
    expect(h.ensureUserDoc).toHaveBeenCalledWith({ uid: 'u1', displayName: 'Ana', photoURL: null })
  })

  it('un "ready" repetido del mismo usuario no rearranca (el editor sigue montado)', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar: null })
    startApp(root)
    emit(ready)
    await flush()
    const editor = root.querySelector('.screen-avatar')
    expect(editor).not.toBeNull()
    emit({ ...ready })
    await flush()
    expect(h.ensureUserDoc).toHaveBeenCalledTimes(1)
    expect(root.querySelector('.screen-avatar')).toBe(editor)
  })

  it('un "ready" de otro usuario sí rearranca', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar: null })
    startApp(root)
    emit(ready)
    await flush()
    emit({ ...ready, uid: 'u2' })
    await flush()
    expect(h.ensureUserDoc).toHaveBeenCalledTimes(2)
  })

  it('tras un error, "Reintentar" vuelve a suscribirse sin recargar y un "ready" arranca', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit({ status: 'error', message: 'offline' })
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Reintentar')!
    retry.click()
    expect(h.unwatch).toHaveBeenCalledTimes(1)
    expect(h.listeners).toHaveLength(2)
    emit(ready)
    await flush()
    expect(h.ensureUserDoc).toHaveBeenCalledTimes(1)
  })

  it('tras entrar pinta el lobby, la navegación y el hueco de avisos de retos', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit({ ...ready, isAdmin: true })
    await flush()
    await flush()
    expect(root.querySelector('.screen-lobby')).not.toBeNull()
    expect([...root.querySelectorAll('.nav-link')].map((a) => a.textContent)).toEqual(['Lobby', 'Rankings', 'Perfil', 'Admin'])
    expect(root.querySelector('.toasts')).not.toBeNull()
  })

  it('el aviso de partida en curso aparece en vivo fuera de la partida y se oculta dentro', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit(ready)
    await flush()
    await flush()
    const bar = root.querySelector<HTMLElement>('.banner-active-match')!
    expect(bar.hidden).toBe(true)
    for (const cb of [...h.active]) cb([{ id: 'm1' }])
    expect(bar.hidden).toBe(false)
    expect(bar.querySelector('a')!.getAttribute('href')).toBe('#/match/m1')
    window.location.hash = '#/match/m1'
    await new Promise((r) => setTimeout(r, 10))
    expect(bar.hidden).toBe(true)
    for (const cb of [...h.active]) cb([])
    window.location.hash = '#/lobby'
    await new Promise((r) => setTimeout(r, 10))
    expect(bar.hidden).toBe(true)
  })

  it('al cambiar de pantalla se cierran los diálogos abiertos', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    const { confirmDialog } = await import('../../src/ui/components/modal')
    startApp(root)
    emit(ready)
    await flush()
    await flush()
    const answer = confirmDialog('¿Seguro?', 'texto', 'Sí')
    expect(document.querySelector('dialog')).not.toBeNull()
    window.location.hash = '#/rankings'
    await new Promise((r) => setTimeout(r, 10))
    expect(document.querySelector('dialog')).toBeNull()
    await expect(answer).resolves.toBe(false)
  })

  it('si cerrar sesión falla, vuelve a arrancar la presencia', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    h.signOutUser.mockRejectedValue(new Error('red'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    startApp(root)
    emit(ready)
    await flush()
    await flush()
    expect(h.startPresence).toHaveBeenCalledTimes(1)
    const out = root.querySelector<HTMLButtonElement>('.app-header button')!
    out.click()
    await flush()
    expect(h.stopPresence).toHaveBeenCalledTimes(1)
    expect(h.startPresence).toHaveBeenCalledTimes(2)
  })
})
