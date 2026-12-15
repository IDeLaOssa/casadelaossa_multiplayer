import { signOutUser, watchSession, type SessionState } from '../core/auth'
import { concedePendingAbandons, resumeActiveMatch } from '../core/matches'
import { startPresence } from '../core/presence'
import type { UserDoc } from '../core/types'
import { ensureUserDoc, saveAvatar } from '../core/users'
import { closeAllModals } from './components/modal'
import { h, type Cleanup } from './dom'
import { currentRoute, navigate, onRoute, routeHash, type Route } from './router'
import { mountActiveMatchBanner, type BannerHandle } from './components/active-match-banner'
import { mountChallengeToasts, type ToastHandle } from './components/challenge-toast'
import * as admin from './screens/admin'
import * as avatarEditor from './screens/avatar-editor'
import * as denied from './screens/denied'
import * as loading from './screens/loading'
import * as lobby from './screens/lobby'
import * as login from './screens/login'
import * as match from './screens/match'
import * as profile from './screens/profile'
import * as rankings from './screens/rankings'
import * as result from './screens/result'
import * as sessionError from './screens/session-error'

type Ready = Extract<SessionState, { status: 'ready' }>

/** Rutas que se conservan al recargar (si no hay partida activa a la que volver). */
const KEEP_ON_BOOT: ReadonlySet<Route['name']> = new Set(['lobby', 'result', 'rankings', 'profile', 'admin'])

/**
 * Arranca la web: escucha la sesión, monta el marco (cabecera con el usuario)
 * y pinta la pantalla de cada ruta en el hueco principal.
 */
export function startApp(root: HTMLElement): void {
  // ---- marco ----
  const userName = h('span', { class: 'user-name' })
  const userPic = h('span', { class: 'user-pic', 'aria-hidden': 'true' })
  const signOutBtn = h('button', { class: 'btn btn-small btn-ghost', type: 'button' }, 'Cerrar sesión')
  const nav = h('nav', { class: 'app-nav', 'aria-label': 'Principal' })
  const header = h(
    'header',
    { class: 'app-header', hidden: true },
    h('a', { class: 'brand', href: '#/lobby' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'O'), h('span', { class: 'brand-name' }, 'Casa de la Ossa')),
    nav,
    h('div', { class: 'user-chip' }, userPic, userName, signOutBtn),
  )
  const paintNav = (s: Ready, r: Route): void => {
    const link = (label: string, href: string, active: boolean): HTMLElement =>
      h('a', { class: `nav-link${active ? ' is-active' : ''}`, href, 'aria-current': active ? 'page' : null }, label)
    const links = [
      link('Lobby', '#/lobby', r.name === 'lobby'),
      link('Rankings', routeHash('rankings'), r.name === 'rankings'),
      link('Perfil', routeHash('profile', { uid: s.uid }), r.name === 'profile' && r.params.uid === s.uid),
    ]
    if (s.isAdmin) links.push(link('Admin', '#/admin', r.name === 'admin'))
    nav.replaceChildren(...links)
  }
  const outlet = h('div', { class: 'app-outlet' })
  root.replaceChildren(header, outlet)

  let cleanup: Cleanup = () => {}
  const show = (mount: (c: HTMLElement) => Cleanup): void => {
    try {
      cleanup()
    } catch (err) {
      console.error('pantalla: error al desmontar', err)
    }
    closeAllModals()
    cleanup = () => {}
    cleanup = mount(outlet)
    window.scrollTo?.(0, 0)
  }

  const setUser = (u: UserDoc | null): void => {
    header.hidden = !u
    if (!u) return
    userName.textContent = u.name
    userPic.replaceChildren(
      u.photoURL
        ? h('img', { src: u.photoURL, alt: '', width: 32, height: 32, referrerpolicy: 'no-referrer' })
        : (u.name.trim()[0] ?? '?').toUpperCase(),
    )
  }

  // ---- sesión ----
  let bootSeq = 0
  let session: Ready | null = null
  let stopPresence: (() => void) | null = null
  let toasts: ToastHandle | null = null
  let activeBanner: BannerHandle | null = null
  let offRoute: (() => void) | null = null
  /** Hay una pantalla de error a la vista: un 'ready' nuevo sí debe rearrancar. */
  let errorShowing = false

  const teardown = (): void => {
    bootSeq++
    session = null
    offRoute?.()
    offRoute = null
    stopPresence?.()
    stopPresence = null
    toasts?.destroy()
    toasts = null
    activeBanner?.destroy()
    activeBanner = null
    errorShowing = false
    setUser(null)
  }

  /** Cierra la presencia antes de cerrar sesión (después ya no hay permiso para escribirla). */
  const signOut = async (): Promise<void> => {
    const uid = session?.uid
    const hadPresence = stopPresence !== null
    stopPresence?.()
    stopPresence = null
    try {
      await signOutUser()
    } catch (err) {
      // Seguimos dentro: se vuelve a marcar la presencia de esta pestaña.
      if (hadPresence && uid && session?.uid === uid && !stopPresence) stopPresence = startPresence(uid)
      throw err
    }
  }
  signOutBtn.addEventListener('click', () => {
    signOutBtn.disabled = true
    signOut()
      .catch((err) => console.error('no se pudo cerrar la sesión', err))
      .finally(() => (signOutBtn.disabled = false))
  })

  const renderRoute = (r: Route): void => {
    const s = session
    if (!s) return
    paintNav(s, r)
    toasts?.setHidden(r.name === 'match')
    activeBanner?.setRoute(r)
    switch (r.name) {
      case 'login':
      case 'avatar':
        navigate('#/lobby', { replace: true })
        return
      case 'lobby':
        show((c) => lobby.render(c, { uid: s.uid }))
        return
      case 'match':
        show((c) => match.render(c, { id: r.params.id, uid: s.uid }))
        return
      case 'result':
        show((c) => result.render(c, { id: r.params.id, uid: s.uid }))
        return
      case 'rankings':
        show((c) => rankings.render(c, { game: r.params.game, uid: s.uid }))
        return
      case 'profile':
        show((c) => profile.render(c, { uid: r.params.uid, me: s.uid }))
        return
      case 'admin':
        show((c) => admin.render(c, { isAdmin: s.isAdmin }))
        return
    }
  }

  const boot = async (s: Ready): Promise<void> => {
    const seq = ++bootSeq
    const stale = (): boolean => seq !== bootSeq
    session = s
    show((c) => loading.render(c, { text: 'Entrando…' }))
    try {
      const user = await ensureUserDoc({ uid: s.uid, displayName: s.name, photoURL: s.photoURL })
      if (stale()) return
      setUser(user)

      if (!user.avatar) {
        navigate('#/avatar', { replace: true })
        await new Promise<void>((resolve) => {
          show((c) =>
            avatarEditor.render(c, {
              onConfirm: async (avatar) => {
                try {
                  await saveAvatar(s.uid, avatar)
                } catch (err) {
                  // Ya tenía avatar (otra pestaña lo creó): seguimos al lobby con el guardado.
                  if (!(err instanceof Error && err.message === 'avatar-locked')) throw err
                }
                resolve()
              },
            }),
          )
        })
        if (stale()) return
        show((c) => loading.render(c, { text: 'Entrando…' }))
      }

      stopPresence = startPresence(s.uid)
      try {
        await concedePendingAbandons(s.uid)
      } catch (err) {
        console.error('no se pudieron cerrar las partidas abandonadas', err)
      }
      if (stale()) return
      let matchId: string | null = null
      try {
        matchId = await resumeActiveMatch(s.uid)
      } catch (err) {
        console.error('no se pudo comprobar si hay una partida activa', err)
      }
      if (stale()) return

      toasts = mountChallengeToasts(root, s.uid)
      activeBanner = mountActiveMatchBanner(root, outlet, s.uid)
      offRoute = onRoute(renderRoute)
      const r = currentRoute()
      const target = matchId
        ? routeHash('match', { id: matchId })
        : KEEP_ON_BOOT.has(r.name)
          ? routeHash(r.name, r.params)
          : '#/lobby'
      navigate(target, { replace: true })
    } catch (err) {
      if (stale()) return
      console.error('arranque: error', err)
      const message = err instanceof Error ? err.message : String(err)
      showError(message)
    }
  }

  const showError = (message: string): void => {
    errorShowing = true
    show((c) => sessionError.render(c, { message, onRetry: retry, onSignOut: () => void signOut() }))
  }

  /** Vuelve a comprobar el acceso sin recargar: al resuscribirse, Auth emite el usuario actual. */
  const retry = (): void => {
    unwatch()
    teardown()
    show((c) => loading.render(c, { text: 'Comprobando acceso…' }))
    unwatch = watchSession(onSession)
  }

  const onSession = (state: SessionState): void => {
    switch (state.status) {
      case 'signed-out':
        teardown()
        navigate('#/login', { replace: true })
        show((c) => login.render(c))
        return
      case 'denied':
        teardown()
        navigate('#/login', { replace: true })
        show((c) => denied.render(c, { email: state.email }))
        return
      case 'error':
        teardown()
        showError(state.message)
        return
      case 'ready':
        // Un 'ready' repetido del mismo usuario no debe tirar el editor ni sacarle de la partida.
        if (session && session.uid === state.uid && !errorShowing) {
          session = state
          return
        }
        teardown()
        void boot(state)
        return
    }
  }
  let unwatch = watchSession(onSession)
}
