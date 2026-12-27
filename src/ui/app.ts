import { signOutUser, watchSession, type SessionState } from '../core/auth'
import { concedePendingAbandons, resumeActiveMatch } from '../core/matches'
import { startPresence } from '../core/presence'
import type { Avatar, UserDoc } from '../core/types'
import { ensureUserDoc, saveAvatar, watchUsers } from '../core/users'
import { globalRating } from '../core/elo'
import { resetChampion, startChampion } from './champion'
import { closeAllModals } from './components/modal'
import { h, type Cleanup } from './dom'
import { currentRoute, navigate, onRoute, routeHash, type Route } from './router'
import { backToMenu } from './components/back-button'
import { sectionNav, sectionOf } from './components/section-nav'
import { mountActiveMatchBanner, type BannerHandle } from './components/active-match-banner'
import { mountChallengeToasts, type ToastHandle } from './components/challenge-toast'
import * as admin from './screens/admin'
import * as avatarEditor from './screens/avatar-editor'
import * as denied from './screens/denied'
import * as loading from './screens/loading'
import * as login from './screens/login'
import * as amigos from './screens/amigos'
import * as games from './screens/games'
import * as match from './screens/match'
import * as menu from './screens/menu'
import * as practice from './screens/practice'
import * as profile from './screens/profile'
import * as rankings from './screens/rankings'
import * as result from './screens/result'
import * as sessionError from './screens/session-error'
import { mountTournament } from './screens/tournament'
import { resetMenuPhotoCache } from './menu-photo-cache'

/** La pantalla de análisis se carga al abrirla: así el bundle principal no crece. */
function mountAnalysisLazy(c: HTMLElement, p: { matchId: string; uid: string }): Cleanup {
  let view: { destroy(): void } | null = null
  let cancelled = false
  void import('./screens/analysis')
    .then((m) => {
      if (!cancelled) view = m.mountAnalysis(c, p)
    })
    .catch((err) => {
      console.error('no se pudo cargar la pantalla de análisis', err)
      if (cancelled) return
      c.replaceChildren(
        h('main', { class: 'screen' }, h('p', { role: 'alert' }, 'No se ha podido cargar la partida'), h('a', { class: 'btn btn-primary', href: routeHash('menu') }, 'Volver')),
      )
    })
  return () => {
    cancelled = true
    view?.destroy()
  }
}

type Ready = Extract<SessionState, { status: 'ready' }>

/** Rutas que se conservan al recargar (si no hay partida activa a la que volver). */
const KEEP_ON_BOOT: ReadonlySet<Route['name']> = new Set(['menu', 'juegos', 'entrenar', 'amigos', 'result', 'rankings', 'profile', 'admin', 'analisis', 'torneo'])

/**
 * Arranca la web: escucha la sesión, monta el marco (cabecera con el usuario)
 * y pinta la pantalla de cada ruta en el hueco principal.
 */
export function startApp(root: HTMLElement): void {
  // ---- marco ----
  const backSlot = h('span', { class: 'back-slot' })
  const eloChip = h('span', { class: 'elo-chip' })
  const adminSlot = h('span', { class: 'admin-slot' })
  const navSlot = h('span', { class: 'nav-slot' })
  const signOutBtn = h('button', { class: 'btn btn-small btn-ghost', type: 'button' }, 'Salir')
  const header = h(
    'header',
    { class: 'app-header', hidden: true },
    backSlot,
    h('a', { class: 'brand', href: '#/menu' }, 'Casa de la ', h('span', { class: 'brand-accent' }, 'Ossa')),
    navSlot,
    eloChip,
    adminSlot,
    signOutBtn,
  )
  const paintHeader = (s: Ready, r: Route): void => {
    const section = sectionOf(r, s.uid)
    const inMatch = r.name === 'match'
    backSlot.replaceChildren(...(section || inMatch ? [] : [backToMenu()]))
    navSlot.replaceChildren(...(inMatch ? [] : [sectionNav(s.uid, section)]))
    // La sección da el color a la página (album.css).
    if (section) root.dataset.section = section
    else delete root.dataset.section
    adminSlot.replaceChildren(...(s.isAdmin ? [h('a', { class: 'nav-link', href: '#/admin' }, 'Admin')] : []))
  }
  const outlet = h('div', { class: 'app-outlet' })
  root.replaceChildren(header, outlet)

  let cleanup: Cleanup = () => {}
  /** Pantalla con ruta que hay montada (para no rehacer Juegos al cambiar de juego). */
  let lastRoute: Route['name'] | null = null
  /** Último juego que el propio carrusel puso en el hash (un hash escrito a mano no coincide). */
  let emittedGame: string | null = null
  const show = (mount: (c: HTMLElement) => Cleanup, name: Route['name'] | null = null): void => {
    lastRoute = name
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
    if (!u) {
      delete root.dataset.section
      return
    }
    const elo = globalRating(u.ratings ?? {})
    eloChip.textContent = `${u.name.toUpperCase()} · ${elo ?? '—'}`
  }

  // ---- sesión ----
  let bootSeq = 0
  let session: Ready | null = null
  /** Mi documento, al día (lo usa el entrenamiento). */
  let myUser: UserDoc | null = null
  /** Avatar propio, al día: punto de partida del editor. */
  let myAvatar: Avatar | null = null
  let stopPresence: (() => void) | null = null
  /** Mantiene al día el chip de la cabecera (el ELO cambia tras cada partida). */
  let stopMe: (() => void) | null = null
  let toasts: ToastHandle | null = null
  let activeBanner: BannerHandle | null = null
  let offRoute: (() => void) | null = null
  /** Hay una pantalla de error a la vista: un 'ready' nuevo sí debe rearrancar. */
  let errorShowing = false

  const teardown = (): void => {
    bootSeq++
    session = null
    myAvatar = null
    myUser = null
    offRoute?.()
    offRoute = null
    stopPresence?.()
    stopPresence = null
    stopMe?.()
    stopMe = null
    toasts?.destroy()
    toasts = null
    activeBanner?.destroy()
    activeBanner = null
    errorShowing = false
    // La escucha de la foto muere con la sesión (permission-denied): olvídala.
    resetMenuPhotoCache()
    resetChampion()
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
    paintHeader(s, r)
    toasts?.setHidden(r.name === 'match')
    activeBanner?.setRoute(r)
    switch (r.name) {
      case 'login':
        navigate('#/menu', { replace: true })
        return
      case 'avatar': {
        const profileHash = routeHash('profile', { uid: s.uid })
        show((c) =>
          avatarEditor.render(c, {
            initial: myAvatar,
            cancelHref: profileHash,
            onConfirm: async (avatar) => {
              await saveAvatar(s.uid, avatar)
              if (session?.uid !== s.uid) return
              myAvatar = avatar
              // Si mientras se guardaba se ha ido a otra pantalla, se queda en ella.
              if (currentRoute().name === 'avatar') navigate(profileHash, { replace: true })
            },
          }),
        )
        return
      }
      case 'juegos':
        // El carrusel cambia de juego con navigate(replace): no hay que rehacer la pantalla.
        // Un hash con otro juego (escrito a mano) sí la remonta.
        if (lastRoute === 'juegos' && (r.params.game ?? null) === emittedGame) return
        emittedGame = r.params.game ?? null
        show((c) => games.render(c, { uid: s.uid, game: r.params.game, onGame: (g) => (emittedGame = g) }), 'juegos')
        return
      case 'entrenar':
        // El avatar puede ir por delante del documento (recién guardado).
        show((c) => practice.render(c, { me: { ...myUser!, avatar: myAvatar }, game: r.params.game, circuit: r.params.circuit }))
        return
      case 'menu':
        show((c) => menu.render(c, { uid: s.uid }))
        return
      case 'amigos':
        show((c) => amigos.render(c, { uid: s.uid }), 'amigos')
        return
      case 'match':
        show((c) => match.render(c, { id: r.params.id, uid: s.uid }))
        return
      case 'result':
        show((c) => result.render(c, { id: r.params.id, uid: s.uid }))
        return
      case 'analisis':
        show((c) => mountAnalysisLazy(c, { matchId: r.params.id, uid: s.uid }))
        return
      case 'torneo':
        show((c) => mountTournament(c, { tid: r.params.id, uid: s.uid }))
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
      myUser = user
      myAvatar = user.avatar

      if (!user.avatar) {
        navigate('#/avatar', { replace: true })
        await new Promise<void>((resolve) => {
          show((c) =>
            avatarEditor.render(c, {
              onConfirm: async (avatar) => {
                await saveAvatar(s.uid, avatar)
                if (!stale()) myAvatar = avatar
                resolve()
              },
            }),
          )
        })
        if (stale()) return
        show((c) => loading.render(c, { text: 'Entrando…' }))
      }

      stopPresence = startPresence(s.uid)
      startChampion()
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

      stopMe = watchUsers((list) => {
        const me = list.find((u) => u.uid === s.uid)
        if (!me || stale()) return
        setUser(me)
        myUser = me
        myAvatar = me.avatar
      })
      toasts = mountChallengeToasts(root, s.uid)
      activeBanner = mountActiveMatchBanner(root, outlet, s.uid)
      offRoute = onRoute(renderRoute)
      const r = currentRoute()
      const target = matchId
        ? routeHash('match', { id: matchId })
        : KEEP_ON_BOOT.has(r.name)
          ? routeHash(r.name, r.params)
          : '#/menu'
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
