import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionState } from '../../src/core/auth'

const h = vi.hoisted(() => ({
  listeners: [] as Array<(s: SessionState) => void>,
  unwatch: vi.fn(),
  ensureUserDoc: vi.fn(),
  saveAvatar: vi.fn(),
  startPresence: vi.fn(),
  stopPresence: vi.fn(),
  signOutUser: vi.fn(),
  active: [] as Array<(list: Array<{ id: string }>) => void>,
}))

vi.mock('../../src/core/tournaments', () => ({
  watchOpenTournament: () => () => {},
  watchTournament: () => () => {},
  watchSlots: () => () => {},
  watchEntries: () => () => {},
  watchLatestChampion: () => () => {},
  listFinishedTournaments: async () => [],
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
  saveAvatar: h.saveAvatar,
  watchUsers: vi.fn(() => () => {}),
  ratingOf: vi.fn(() => ({ elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 })),
  rankings: vi.fn(() => []),
}))
vi.mock('../../src/core/presence', () => ({
  startPresence: h.startPresence,
  watchPresence: vi.fn(() => () => {}),
  setPlaying: vi.fn(async () => {}),
}))
vi.mock('../../src/core/menu-photo', () => ({
  watchMenuPhoto: vi.fn(() => () => {}),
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
  watchRecentMatches: vi.fn(() => () => {}),
  watchGroupActiveMatches: vi.fn(() => () => {}),
  watchActiveMatches: (_uid: string, cb: (l: Array<{ id: string }>) => void) => {
    h.active.push(cb)
    return () => {
      const i = h.active.indexOf(cb)
      if (i >= 0) h.active.splice(i, 1)
    }
  },
}))

import { startApp } from '../../src/ui/app'
import { watchUsers } from '../../src/core/users'
import { watchMenuPhoto } from '../../src/core/menu-photo'
import { subscribeMenuPhoto } from '../../src/ui/menu-photo-cache'

const ready: SessionState = { status: 'ready', uid: 'u1', isAdmin: false, name: 'Ana', photoURL: null }
const emit = (s: SessionState): void => h.listeners[h.listeners.length - 1](s)
import { navigate } from '../../src/ui/router'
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

  it('#/avatar abre el editor con el avatar propio; al guardar vuelve a Mi cromo', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    h.saveAvatar.mockReset().mockResolvedValue(undefined)
    startApp(root)
    emit(ready)
    await flush()
    navigate('#/avatar', { replace: true })
    expect(root.querySelector('.section-nav [aria-current]')!.textContent).toBe('Mi cromo')
    expect(root.querySelector<HTMLInputElement>('#av-number')!.value).toBe('7')
    root.querySelector<HTMLButtonElement>('[aria-label="Sumar uno"]')!.click()
    const save = root.querySelector<HTMLButtonElement>('.avatar-save')!
    expect(save.textContent).toBe('Guardar cambios')
    h.saveAvatar.mockRejectedValueOnce(new Error('offline'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    save.click()
    await flush()
    log.mockRestore()
    expect(root.querySelector('.form-status')!.textContent).toContain('No se ha podido guardar')
    expect(save.disabled).toBe(false)
    save.click()
    await flush()
    expect(h.saveAvatar).toHaveBeenLastCalledWith('u1', { ...avatar, number: 8 })
    expect(window.location.hash).toBe('#/profile/u1')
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

  it('tras entrar pinta el menú y el hueco de avisos de retos', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit(ready)
    await flush()
    await flush()
    expect(window.location.hash).toBe('#/menu')
    expect(root.querySelector('.screen-menu')).not.toBeNull()
    expect(root.querySelector('.toasts')).not.toBeNull()
  })

  it('#/entrenar/{juego} monta el entrenamiento sin ocultar los avisos de reto', async () => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar })
    startApp(root)
    emit(ready)
    await flush()
    await flush()
    navigate('#/entrenar/futsal', { replace: true })
    // Montado al momento, con el usuario que la app ya tiene (la escucha de usuarios no contesta nunca).
    expect(root.querySelector('.screen-practice .match-stage .fs-root')).not.toBeNull()
    expect(root.querySelector('.screen-practice .fs-me')!.textContent).toBe('Ana')
    expect(root.querySelector<HTMLElement>('.toasts')!.hidden).toBe(false)
    navigate('#/entrenar/chess', { replace: true })
    expect(window.location.hash).toBe('#/juegos')
  })

  const enter = async (user: Record<string, unknown> = {}, session: SessionState = ready): Promise<void> => {
    h.ensureUserDoc.mockResolvedValue({ uid: 'u1', name: 'Ana', photoURL: null, avatar, ...user })
    startApp(root)
    emit(session)
    await flush()
    await flush()
  }
  const go = async (hash: string): Promise<void> => {
    window.location.hash = hash
    await new Promise((r) => setTimeout(r, 10))
  }

  it('Juegos: el cambio de juego del propio carrusel no remonta, pero un hash escrito a mano con otro juego sí', async () => {
    await enter()
    await go('#/juegos/chess')
    const screen = root.querySelector('.screen-games')!
    expect(screen).not.toBeNull()
    screen.querySelector<HTMLButtonElement>('[aria-label="Fútbol sala"]')!.click()
    expect(window.location.hash).toBe('#/juegos/futsal')
    expect(root.querySelector('.screen-games')).toBe(screen)
    await go('#/juegos/racing')
    const remounted = root.querySelector('.screen-games')!
    expect(remounted).not.toBe(screen)
    expect(remounted.querySelector('.jc-name')!.textContent).toBe('Carreras')
  })

  it('los botones de la cabecera (Salir incluido) miden al menos 44 px de alto', async () => {
    // vitest vacía los .css importados: se lee el archivo directamente (sin tipos de node en este proyecto).
    // @ts-expect-error node:fs no está en los tipos del proyecto
    const { readFileSync } = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string }
    const css = readFileSync('src/ui/styles.css', 'utf8')
    const rule = /\.app-header \.btn\b[^{]*\{([^}]*)\}/.exec(css)
    expect(rule, 'falta una regla .app-header .btn').not.toBeNull()
    expect(Number(/min-height:\s*(\d+)px/.exec(rule![1])?.[1])).toBeGreaterThanOrEqual(44)
    await enter()
    expect(root.querySelector('.app-header .btn')!.textContent).toBe('Salir')
  })

  it('en #/menu la cabecera no tiene .btn-back', async () => {
    await enter()
    expect(root.querySelector('.app-header .btn-back')).toBeNull()
  })

  it('la barra marca la sección, da su color a la página y sustituye al botón de volver', async () => {
    await enter()
    for (const [hash, section] of [['#/menu', 'grupo'], ['#/juegos', 'jugar'], ['#/rankings', 'clasificacion'], ['#/profile/u1', 'cromo']]) {
      await go(hash)
      const on = [...root.querySelectorAll('.section-nav [aria-current="page"]')]
      expect(on.map((a) => a.getAttribute('data-section'))).toEqual([section])
      expect(root.dataset.section).toBe(section)
      expect(root.querySelector('.btn-back')).toBeNull()
    }
  })

  it('fuera de las secciones (p. ej. el perfil de otra persona) hay un .btn-back al grupo', async () => {
    await enter()
    await go('#/profile/otra')
    const back = root.querySelector('.app-header .btn-back')!
    expect(back.getAttribute('href')).toBe('#/menu')
    expect(back.textContent).toBe('‹ GRUPO')
    expect(root.querySelector('.section-nav [aria-current]')).toBeNull()
    expect(root.dataset.section).toBeUndefined()
  })

  it('en #/match/x no hay .btn-back ni barra de secciones', async () => {
    await enter()
    await go('#/match/x')
    expect(root.querySelector('.btn-back')).toBeNull()
    expect(root.querySelector('.section-nav')).toBeNull()
  })

  it('.elo-chip muestra "NOMBRE · 1284" con rating global', async () => {
    const rating = { elo: 1284, games: 5, wins: 3, losses: 1, draws: 1 }
    await enter({ ratings: { chess: rating } })
    expect(root.querySelector('.elo-chip')!.textContent).toBe('ANA · 1284')
  })

  it('.elo-chip muestra "NOMBRE · —" sin rating global', async () => {
    await enter()
    expect(root.querySelector('.elo-chip')!.textContent).toBe('ANA · —')
  })

  it('.elo-chip se actualiza al cambiar el usuario (p. ej. tras una partida)', async () => {
    vi.mocked(watchUsers).mockClear()
    await enter()
    const rating = { elo: 1220, games: 5, wins: 3, losses: 2, draws: 0 }
    const me = { uid: 'u1', name: 'Ana', photoURL: null, avatar, ratings: { chess: rating } }
    for (const [cb] of vi.mocked(watchUsers).mock.calls) cb([me] as never)
    expect(root.querySelector('.elo-chip')!.textContent).toBe('ANA · 1220')
  })

  it('el enlace Admin solo aparece si isAdmin', async () => {
    await enter()
    expect([...root.querySelectorAll('.app-header a')].some((a) => a.textContent === 'Admin')).toBe(false)
    root.replaceChildren()
    h.listeners.length = 0
    await enter({}, { ...ready, isAdmin: true })
    expect([...root.querySelectorAll('.app-header a')].some((a) => a.textContent === 'Admin')).toBe(true)
  })

  it('al cerrar sesión se suelta la caché de la foto del menú: el siguiente login vuelve a suscribirse', async () => {
    await enter()
    const off = subscribeMenuPhoto(() => {})
    const before = vi.mocked(watchMenuPhoto).mock.calls.length
    emit({ status: 'signed-out' })
    await flush()
    off()
    subscribeMenuPhoto(() => {})
    expect(vi.mocked(watchMenuPhoto).mock.calls.length).toBe(before + 1)
  })

  it('el botón Salir cierra sesión', async () => {
    h.signOutUser.mockResolvedValue(undefined)
    await enter()
    const out = [...root.querySelectorAll<HTMLButtonElement>('.app-header button')].find((b) => b.textContent === 'Salir')!
    out.click()
    await flush()
    expect(h.signOutUser).toHaveBeenCalledTimes(1)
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
    window.location.hash = '#/menu'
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

  it('al recargar en #/analisis/<id> se queda en el análisis y no vuelve al menú', async () => {
    window.location.hash = '#/analisis/m1'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await enter()
    expect(window.location.hash).toBe('#/analisis/m1')
  })

  it('al recargar en #/torneo/<id> se queda en el cuadro', async () => {
    window.location.hash = '#/torneo/t1'
    await enter()
    expect(window.location.hash).toBe('#/torneo/t1')
    expect(root.querySelector('.screen-tournament')).not.toBeNull()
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
    const out = [...root.querySelectorAll<HTMLButtonElement>('.app-header button')].find((b) => b.textContent === 'Salir')!
    out.click()
    await flush()
    expect(h.stopPresence).toHaveBeenCalledTimes(1)
    expect(h.startPresence).toHaveBeenCalledTimes(2)
  })
})
