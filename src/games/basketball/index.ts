import type { GameInstance, GameModule, InputSource, MatchSession } from '../../core/contracts'
import { practiceMatchSession } from '../court/practice'
import { matchMs } from './config'
import { startBasketball, type BcView } from './controller'
import { startBasketballPractice, type PracticeBcView } from './practice'
import type { CourtRenderer } from './render'
import { createTouchPad, mergeInputs } from '../court/touch'
import { HELP_MS, formatClock, measureViewport, netLevel, netText } from '../court/hud'
import type { Side } from './types'
import '../court/court.css'
import './basketball.css'

function setText(e: HTMLElement, text: string): void {
  if (e.textContent !== text) e.textContent = text
}

/** Carga Phaser cuanto antes; el navegador reutiliza la misma promesa del módulo. */
const loadPhaser = () => import('phaser')

/** El indicador de conexión se refresca como mucho cada tanto (ms). */
const NET_REFRESH_MS = 500

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** En el entrenamiento, el bucle local que sustituye al controlador de la partida. */
type PracticeStart = (input: InputSource, onFrame: (v: PracticeBcView) => void) => { ready(): void; stop(): void }

export function mountBasketball(container: HTMLElement, session: MatchSession, practice?: PracticeStart): GameInstance {
  // Lo primero: pedir Phaser y la capa de dibujo, en paralelo con el montaje del DOM.
  const loading = Promise.all([loadPhaser(), import('./render')])
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  let destroyed = false
  let court: CourtRenderer | null = null

  // ---- DOM ----
  const root = el('div', 'bc-root')
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', 'Partido de baloncesto')
  const score = el('div', 'bc-score')
  const myPoints = el('span', 'bc-points')
  const rivalPoints = el('span', 'bc-points')
  const points = el('span', 'bc-board')
  points.setAttribute('aria-live', 'polite')
  points.append(myPoints, el('span', 'bc-dash', ' – '), rivalPoints)
  const clock = el('span', 'bc-clock', formatClock(matchMs()))
  const middle = el('span', 'bc-middle')
  middle.append(points, clock)
  // Línea de conexión bajo los nombres, dentro del marcador. Sin aria-live: cambia a menudo
  // y no debe interrumpir al lector de pantalla.
  const net = el('p', 'bc-net', '— ms')
  const myName = el('span', 'bc-name bc-me', session.me.name)
  const rivalName = el('span', 'bc-name bc-rival', session.opponent.name)
  myName.dataset.player = 'me'
  rivalName.dataset.player = 'opponent'
  score.append(myName, middle, rivalName, net)
  if (practice) {
    score.classList.add('is-practice')
    // La racha en el sitio del marcador y la mejor en el del reloj; sin rival ni conexión.
    rivalName.textContent = 'Entrenamiento'
    delete rivalName.dataset.player
    points.replaceChildren('Racha ', myPoints)
    myPoints.textContent = '0'
    clock.textContent = 'Mejor 0'
    net.hidden = true
  }
  const wait = el('p', 'bc-wait', 'Esperando al rival…')
  wait.setAttribute('role', 'status')
  wait.hidden = true
  const stage = el('div', 'bc-stage')
  stage.append(el('p', 'bc-loading', 'Cargando la pista…'))
  const courtBox = el('div', 'bc-court')
  courtBox.append(stage, wait)
  // Un dedo en la pista (que se escapa del joystick, un segundo dedo) no es un clic: sin esto
  // la entrada de ratón lo tomaría por el botón 0 y cargaría el tiro. El ratón sí tira.
  const onCourtDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') e.stopPropagation()
  }
  courtBox.addEventListener('pointerdown', onCourtDown)
  // Controles, en un rótulo sobre la pista durante los primeros segundos: el de teclado en
  // escritorio y el táctil en el móvil (CSS).
  const help = el('p', 'bc-help')
  help.append(
    el('span', 'bc-help-keys', `Mover: WASD o flechas · Tirar: Espacio (mantén y suelta en el verde; toque: finta) · Crossover: Shift${practice ? '' : ' · Robar/Tapón: Q'}`),
    el('span', 'bc-help-touch', 'Arrastra a la izquierda para moverte · Mantén Tirar y suelta en el verde (toque: finta)'),
  )
  const pad = createTouchPad({ action1: 'Tirar', dribble: 'Crossover', steal: practice ? undefined : 'Robar' })
  root.append(courtBox, score, help, pad.el)
  container.append(root)
  const helpTimer = setTimeout(() => (help.hidden = true), HELP_MS)

  const setScore = (mine: number, theirs: number) => {
    myPoints.textContent = String(mine)
    rivalPoints.textContent = String(theirs)
  }
  if (!practice) setScore(0, 0)

  let netAt = -Infinity
  function showNet(v: BcView) {
    const now = performance.now()
    if (now - netAt < NET_REFRESH_MS) return
    netAt = now
    const rtt = v.rttMs
    net.textContent = netText(v.transport, session.net.route?.() ?? null, rtt)
    net.dataset.level = netLevel(rtt)
  }

  // Solo para la e2e: con emuladores, el transporte en uso queda en `data-transport` y la
  // última vista (mundo propio) en `window.__bcView`, para que la prueba sepa dónde está el balón.
  const exposeTransport = import.meta.env.VITE_USE_EMULATORS === 'true'

  function onFrame(v: BcView) {
    if (destroyed) return
    const w = v.world
    if (practice) {
      const p = (v as PracticeBcView).practice
      setText(myPoints, String(p.streak))
      setText(clock, `Mejor ${p.best}`)
    } else {
      setScore(w.score[mySide], w.score[rival])
      clock.textContent = w.golden ? 'CANASTA DE ORO' : formatClock(w.clockMs)
      clock.classList.toggle('bc-golden', w.golden)
      showNet(v)
    }
    pad.setLabel('steal', v.canBlock ? 'Tapón' : 'Robar')
    wait.hidden = !v.waiting
    if (exposeTransport) {
      root.dataset.transport = v.transport
      ;(window as unknown as { __bcView?: BcView }).__bcView = v
    }
    court?.draw(v)
  }

  // El controlador lee la entrada de la partida (teclado y ratón) sumada al pad táctil.
  const input = mergeInputs(session.input, pad)
  const controller = practice ? practice(input, onFrame) : startBasketball({ ...session, input }, onFrame)

  // ---- Phaser, de forma diferida ----
  // Con la pista dibujada, el controlador empieza a saludar al rival.
  loading
    .then(([Phaser, { createCourtRenderer }]) => {
      if (destroyed) return
      stage.replaceChildren()
      court = createCourtRenderer(
        Phaser,
        stage,
        mySide,
        () => {
          if (!destroyed) controller.ready()
        },
        { mine: session.me.avatar, rival: session.opponent.avatar },
        measureViewport(stage, score, pad.el),
      )
    })
    .catch((err) => {
      console.error('baloncesto: no se pudo cargar la pista', err)
      if (destroyed) return
      stage.replaceChildren(el('p', 'bc-loading', 'No se ha podido cargar la pista. Recarga la página.'))
    })

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      controller.stop()
      clearTimeout(helpTimer)
      // Solo el pad: la entrada de la sesión es de quien la creó.
      pad.destroy()
      court?.destroy()
      court = null
      courtBox.removeEventListener('pointerdown', onCourtDown)
      if (exposeTransport) delete (window as unknown as { __bcView?: BcView }).__bcView
      root.remove()
    },
  }
}

export const basketballModule: GameModule = {
  id: 'basketball',
  name: 'Baloncesto',
  mode: 'realtime',
  preload: loadPhaser,
  mount: (container, session) => mountBasketball(container, session),
  practice: (container, session) =>
    mountBasketball(container, practiceMatchSession('basketball', session, ''), (input, onFrame) => startBasketballPractice(input, onFrame)),
  immersive: true,
}
