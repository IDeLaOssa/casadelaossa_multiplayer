import type { GameInstance, InputSource, GameModule, MatchSession } from '../../core/contracts'
import { practiceMatchSession } from '../court/practice'
import { matchMs } from './config'
import { startFutsal, type FsView } from './controller'
import { createMouseAim } from './mouse-aim'
import { startFutsalPractice, withHeadroom } from './practice'
import type { PitchRenderer } from './render'
import { createTouchPad, mergeInputs } from '../court/touch'
import { screenToField } from '../court/camera'
import { HELP_MS, formatClock, measureViewport, netLevel, netText } from '../court/hud'
import type { Side, Vec } from './types'
import '../court/court.css'
import './futsal.css'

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
type PracticeStart = (input: InputSource, onFrame: (v: FsView) => void, touchAim: () => Vec | null) => { ready(): void; stop(): void }

export function mountFutsal(container: HTMLElement, session: MatchSession, practice?: PracticeStart): GameInstance {
  // Lo primero: pedir Phaser y la capa de dibujo, en paralelo con el montaje del DOM.
  const loading = Promise.all([loadPhaser(), import('./render')])
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  let destroyed = false
  let pitch: PitchRenderer | null = null

  // ---- DOM ----
  const root = el('div', 'fs-root')
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', 'Partido de fútbol sala')
  const score = el('div', 'fs-score')
  const myGoals = el('span', 'fs-goals')
  const rivalGoals = el('span', 'fs-goals')
  const goals = el('span', 'fs-board')
  goals.setAttribute('aria-live', 'polite')
  goals.append(myGoals, el('span', 'fs-dash', ' – '), rivalGoals)
  const clock = el('span', 'fs-clock', formatClock(matchMs()))
  const middle = el('span', 'fs-middle')
  middle.append(goals, clock)
  // Línea de conexión bajo los nombres, dentro del marcador. Sin aria-live: cambia a menudo
  // y no debe interrumpir al lector de pantalla.
  const net = el('p', 'fs-net', '— ms')
  const myName = el('span', 'fs-name fs-me', session.me.name)
  const rivalName = el('span', 'fs-name fs-rival', session.opponent.name)
  myName.dataset.player = 'me'
  rivalName.dataset.player = 'opponent'
  score.append(myName, middle, rivalName, net)
  if (practice) {
    score.classList.add('is-practice')
    // Solo cuentan mis goles; sin rival, reloj ni conexión.
    rivalName.textContent = 'Entrenamiento'
    delete rivalName.dataset.player
    goals.replaceChildren(myGoals)
    clock.textContent = 'goles'
    net.hidden = true
  }
  const wait = el('p', 'fs-wait', 'Esperando al rival…')
  wait.setAttribute('role', 'status')
  wait.hidden = true
  const stage = el('div', 'fs-stage')
  stage.append(el('p', 'fs-loading', 'Cargando el campo…'))
  const pitchBox = el('div', 'fs-pitch')
  pitchBox.append(stage, wait)
  // Un dedo en el campo (que se escapa del joystick, un segundo dedo) no es un clic: sin esto
  // la entrada de ratón lo tomaría por el botón 0 y cargaría el chute. El ratón sí chuta.
  const onPitchDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') e.stopPropagation()
  }
  pitchBox.addEventListener('pointerdown', onPitchDown)

  // Apuntado con el ratón: el último punto del ratón sobre el lienzo, solo si se mueve o hace clic
  // (mouse-aim.ts). Pasa a coordenadas del campo al leerlo, con la inversa de la cámara (que se
  // mueve aunque el ratón esté quieto). Solo ratón: un dedo no apunta.
  const mouseAim = createMouseAim()
  /** Mi jugador en el último fotograma (para conservar la dirección de una carga). */
  let myPlayer: { x: number; y: number } | null = null
  /** Si se está cargando el chute (lo pone la entrada, más abajo). */
  let shooting = () => false
  const aimPoint = () => {
    const c = pitch?.camera()
    return mouseAim.aim(performance.now(), shooting(), myPlayer, (p) => (c ? screenToField(c.cam, c.view, p) : null))
  }
  const onPitchAim = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    const canvas = stage.querySelector('canvas')
    if (!canvas) return
    const r = canvas.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    const client = { x: e.clientX, y: e.clientY }
    const local = { x: e.clientX - r.left, y: e.clientY - r.top }
    if (e.type === 'pointerdown') mouseAim.press(client, local, performance.now(), e.button === 0)
    else mouseAim.move(client, local, performance.now())
  }
  const onMouseRelease = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') mouseAim.release(performance.now())
  }
  window.addEventListener('pointerup', onMouseRelease)
  window.addEventListener('pointercancel', onMouseRelease)
  // Al salir el ratón del campo el apuntado caduca: los chutes con solo teclado vuelven a ir rectos.
  const onPitchLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') mouseAim.leave()
  }
  pitchBox.addEventListener('pointerleave', onPitchLeave)
  pitchBox.addEventListener('pointermove', onPitchAim)
  pitchBox.addEventListener('pointerdown', onPitchAim)

  // Controles, en un rótulo sobre el campo durante los primeros segundos: el de teclado en
  // escritorio y el táctil en el móvil (CSS).
  const help = el('p', 'fs-help')
  help.append(
    el('span', 'fs-help-keys', `Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Apuntar: ratón · ${practice ? 'Regate' : 'Regate / Robar'}: Shift`),
    el('span', 'fs-help-touch', 'Arrastra a la izquierda para moverte · Mantén Chutar para cargar y arrástralo para apuntar'),
  )
  const pad = createTouchPad({ action1: 'Chutar', dribble: 'Regate', steal: practice ? undefined : 'Robar' })
  root.append(pitchBox, score, help, pad.el)
  container.append(root)
  const helpTimer = setTimeout(() => (help.hidden = true), HELP_MS)

  const setScore = (mine: number, theirs: number) => {
    myGoals.textContent = String(mine)
    rivalGoals.textContent = String(theirs)
  }
  setScore(0, 0)

  let netAt = -Infinity
  function showNet(v: FsView) {
    const now = performance.now()
    if (now - netAt < NET_REFRESH_MS) return
    netAt = now
    const rtt = v.rttMs
    net.textContent = netText(v.transport, session.net.route?.() ?? null, rtt)
    net.dataset.level = netLevel(rtt)
  }

  // Solo para la e2e: con emuladores, el transporte en uso queda en `data-transport` y la
  // última vista (mundo propio) en `window.__fsView`, para que la prueba sepa dónde está el balón.
  const exposeTransport = import.meta.env.VITE_USE_EMULATORS === 'true'

  function onFrame(v: FsView) {
    if (destroyed) return
    const w = v.world
    myPlayer = w.players[mySide]
    setScore(w.score[mySide], w.score[rival])
    if (!practice) {
      clock.textContent = w.golden ? 'GOL DE ORO' : formatClock(w.clockMs)
      clock.classList.toggle('fs-golden', w.golden)
      showNet(v)
    }
    wait.hidden = !v.waiting
    if (exposeTransport) {
      root.dataset.transport = v.transport
      ;(window as unknown as { __fsView?: FsView }).__fsView = v
    }
    pitch?.draw(v)
  }

  // El controlador lee la entrada de la partida (teclado y ratón) sumada al pad táctil.
  // El apuntado lo da el campo (no el contenedor de la sesión): se sobreescribe aquí.
  // En el fútbol Shift también roba (la física decide: regate con balón, robo sin él). Se hace solo
  // con la entrada del teclado: el botón «Regate» del pad táctil nunca roba, y el baloncesto no cambia.
  const keys: InputSource = {
    ...session.input,
    get: (a) => (a === 'steal' ? Math.max(session.input.get('steal'), session.input.get('dribble')) : session.input.get(a)),
    destroy: () => session.input.destroy(),
  }
  const merged = mergeInputs(keys, pad)
  shooting = () => merged.get('action1') > 0
  const input: InputSource = {
    get: (a) => (a === 'aimX' ? (aimPoint()?.x ?? 0) : a === 'aimY' ? (aimPoint()?.y ?? 0) : merged.get(a)),
    hasPointer: () => aimPoint() !== null,
    destroy: () => merged.destroy(),
  }
  const touchAim = () => pad.aimDir()
  const controller = practice ? practice(input, onFrame, touchAim) : startFutsal({ ...session, input }, onFrame, undefined, { touchAim })

  // ---- Phaser, de forma diferida ----
  // Con el campo dibujado, el controlador empieza a saludar al rival.
  loading
    .then(([Phaser, { createPitchRenderer }]) => {
      if (destroyed) return
      stage.replaceChildren()
      pitch = createPitchRenderer(
        Phaser,
        stage,
        mySide,
        () => {
          if (!destroyed) controller.ready()
        },
        { mine: session.me.avatar, rival: session.opponent.avatar },
        practice ? withHeadroom(measureViewport(stage, score, pad.el)) : measureViewport(stage, score, pad.el),
      )
    })
    .catch((err) => {
      console.error('fútbol sala: no se pudo cargar el campo', err)
      if (destroyed) return
      stage.replaceChildren(el('p', 'fs-loading', 'No se ha podido cargar el campo. Recarga la página.'))
    })

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      controller.stop()
      clearTimeout(helpTimer)
      // Solo el pad: la entrada de la sesión es de quien la creó.
      pad.destroy()
      pitch?.destroy()
      pitch = null
      pitchBox.removeEventListener('pointerdown', onPitchDown)
      pitchBox.removeEventListener('pointerleave', onPitchLeave)
      pitchBox.removeEventListener('pointermove', onPitchAim)
      pitchBox.removeEventListener('pointerdown', onPitchAim)
      window.removeEventListener('pointerup', onMouseRelease)
      window.removeEventListener('pointercancel', onMouseRelease)
      if (exposeTransport) delete (window as unknown as { __fsView?: FsView }).__fsView
      root.remove()
    },
  }
}

export const futsalModule: GameModule = {
  id: 'futsal',
  name: 'Fútbol sala',
  mode: 'realtime',
  options: [
    {
      key: 'keeper',
      label: 'Porteros',
      choices: [
        // La primera es la que el reto preselecciona: por defecto, Normales.
        { value: 'normal', label: 'Normales' },
        { value: 'facil', label: 'Fáciles' },
        { value: 'dificil', label: 'Difíciles' },
      ],
    },
  ],
  preload: loadPhaser,
  mount: (container, session) => mountFutsal(container, session),
  practice: (container, session) =>
    mountFutsal(container, practiceMatchSession('futsal', session, 'Portero'), (input, onFrame, touchAim) =>
      startFutsalPractice(input, onFrame, undefined, { touchAim }),
    ),
  immersive: true,
}
