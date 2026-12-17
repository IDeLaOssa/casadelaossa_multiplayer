import type { GameInstance, GameModule, MatchSession } from '../../core/contracts'
import { matchMs } from './config'
import { startFutsal, type FsView } from './controller'
import type { PitchRenderer } from './render'
import { createTouchPad, mergeInputs } from './touch'
import type { Side } from './types'
import './futsal.css'

/** Carga Phaser cuanto antes; el navegador reutiliza la misma promesa del módulo. */
const loadPhaser = () => import('phaser')

/** El indicador de conexión se refresca como mucho cada tanto (ms). */
const NET_REFRESH_MS = 500
const NET_WARN_MS = 120
const NET_BAD_MS = 250
const TRANSPORT_LABEL: Record<FsView['transport'], string> = { p2p: 'Directa', relay: 'Relé', store: 'Firestore' }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** m:ss, redondeando hacia arriba (el reloj marca «3:00» hasta que pasa el primer segundo). */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function mountFutsal(container: HTMLElement, session: MatchSession): GameInstance {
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
  score.append(el('span', 'fs-name fs-me', session.me.name), middle, el('span', 'fs-name fs-rival', session.opponent.name), net)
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
  // Controles, en una línea bajo el campo: el de teclado en escritorio y el táctil en el móvil (CSS).
  const help = el('p', 'fs-help')
  help.append(
    el('span', 'fs-help-keys', 'Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Regate: Shift · Robar: Q'),
    el('span', 'fs-help-touch', 'Arrastra a la izquierda para moverte · Mantén Chutar para cargar el tiro'),
  )
  const pad = createTouchPad()
  root.append(score, pitchBox, help, pad.el)
  container.append(root)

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
    net.textContent = `${v.transport === 'p2p' && session.net.route?.() === 'turn' ? 'TURN' : TRANSPORT_LABEL[v.transport]} · ${rtt === null ? '—' : rtt} ms`
    net.dataset.level = rtt === null || rtt < NET_WARN_MS ? 'ok' : rtt < NET_BAD_MS ? 'warn' : 'bad'
  }

  // Solo para la e2e: con emuladores, el transporte en uso queda en `data-transport` y la
  // última vista (mundo propio) en `window.__fsView`, para que la prueba sepa dónde está el balón.
  const exposeTransport = import.meta.env.VITE_USE_EMULATORS === 'true'

  function onFrame(v: FsView) {
    if (destroyed) return
    const w = v.world
    setScore(w.score[mySide], w.score[rival])
    clock.textContent = w.golden ? 'GOL DE ORO' : formatClock(w.clockMs)
    clock.classList.toggle('fs-golden', w.golden)
    wait.hidden = !v.waiting
    showNet(v)
    if (exposeTransport) {
      root.dataset.transport = v.transport
      ;(window as unknown as { __fsView?: FsView }).__fsView = v
    }
    pitch?.draw(v)
  }

  // El controlador lee la entrada de la partida (teclado y ratón) sumada al pad táctil.
  const controller = startFutsal({ ...session, input: mergeInputs(session.input, pad) }, onFrame)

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
      // Solo el pad: la entrada de la sesión es de quien la creó.
      pad.destroy()
      pitch?.destroy()
      pitch = null
      pitchBox.removeEventListener('pointerdown', onPitchDown)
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
  mount: mountFutsal,
}
