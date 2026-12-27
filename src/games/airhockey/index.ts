import type { GameInstance, GameModule, MatchSession } from '../../core/contracts'
import { practiceMatchSession } from '../court/practice'
import { startAirHockey, type View } from './controller'
import { isLandscape, pointerToWorld } from './orient'
import { initialWorld, type Side, type Vec } from './physics'
import { startAirHockeyPractice } from './practice'
import type { TableRenderer } from './render'
import './airhockey.css'

/** Carga Phaser cuanto antes; el navegador reutiliza la misma promesa del módulo. */
const loadPhaser = () => import('phaser')

const TRANSPORT_NAME: Record<View['transport'], string> = { p2p: 'Directa', relay: 'Relé', store: 'Firestore' }
/** Ida y vuelta a partir de la cual el indicador pasa a ámbar y a rojo. */
const NET_WARN_MS = 120
const NET_BAD_MS = 250
const NET_REFRESH_MS = 500

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** En el entrenamiento, el bucle local que sustituye al controlador de la partida. */
type PracticeStart = (toWorld: (px: Vec) => Vec | null, onFrame: (v: View) => void) => { ready(): void; stop(): void }

export function mountAirHockey(container: HTMLElement, session: MatchSession, practice?: PracticeStart): GameInstance {
  // Lo primero: pedir Phaser y la capa de dibujo, en paralelo con el montaje del DOM.
  const loading = Promise.all([loadPhaser(), import('./render')])
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  let destroyed = false
  let table: TableRenderer | null = null

  // ---- DOM ----
  const root = el('div', 'ah-root')
  root.setAttribute('aria-label', 'Partida de air hockey')
  const score = el('div', 'ah-score')
  const myGoals = el('span', 'ah-goals')
  const rivalGoals = el('span', 'ah-goals')
  const goals = el('span', 'ah-board')
  goals.setAttribute('aria-live', 'polite')
  goals.append(myGoals, el('span', 'ah-dash', ' – '), rivalGoals)
  const myName = el('span', 'ah-name ah-me', session.me.name)
  const rivalName = el('span', 'ah-name ah-rival', session.opponent.name)
  myName.dataset.player = 'me'
  rivalName.dataset.player = 'opponent'
  score.append(myName, goals, rivalName)
  // Estado de la conexión: transporte y ida y vuelta. Sin aria-live (cambia a menudo).
  const netInfo = el('p', 'ah-net', 'Conectando…')
  const wait = el('p', 'ah-wait', 'Esperando al rival…')
  wait.setAttribute('role', 'status')
  wait.hidden = true
  const stage = el('div', 'ah-stage')
  stage.append(el('p', 'ah-loading', 'Cargando la mesa…'))
  const tableBox = el('div', 'ah-table')
  tableBox.append(stage, wait)
  if (practice) {
    delete rivalName.dataset.player
    netInfo.textContent = 'Entrenamiento'
    netInfo.classList.add('ah-practice')
  }
  root.append(score, netInfo, tableBox)
  container.append(root)

  // ---- orientación ----
  let landscape = isLandscape(root.clientWidth, root.clientHeight)
  root.dataset.orient = landscape ? 'landscape' : 'portrait'
  /** La mesa ha girado y aún no hay un puntero nuevo: el último apunta a otro sitio. */
  let stalePointer = false
  const resize =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const next = isLandscape(root.clientWidth, root.clientHeight)
          if (next === landscape) return
          landscape = next
          stalePointer = true
          root.dataset.orient = landscape ? 'landscape' : 'portrait'
          table?.setLandscape(landscape)
        })
      : null
  resize?.observe(root)

  const setScore = (mine: number, theirs: number) => {
    myGoals.textContent = String(mine)
    rivalGoals.textContent = String(theirs)
  }
  setScore(0, 0)

  // ---- puntero → mundo ----
  const home = initialWorld().mallets[mySide]
  // Con el dedo, el mazo va un poco por encima (en pantalla) para que se vea.
  let touch = false
  const notePointer = (e: Event) => {
    touch = (e as PointerEvent).pointerType === 'touch'
    stalePointer = false
  }
  container.addEventListener('pointerdown', notePointer)
  container.addEventListener('pointermove', notePointer)

  /** `px` llega en px de `container`; el lienzo puede estar escalado (FIT) y desplazado dentro. */
  function toWorld(px: Vec): Vec | null {
    if (stalePointer) return null
    const canvas = stage.querySelector('canvas')
    const cr = canvas?.getBoundingClientRect()
    if (!cr || cr.width <= 0 || cr.height <= 0) return { x: home.x, y: home.y }
    const kr = container.getBoundingClientRect()
    const onTable = { x: px.x - (cr.left - kr.left), y: px.y - (cr.top - kr.top) }
    return pointerToWorld(onTable, { w: cr.width, h: cr.height }, mySide, landscape, touch)
  }

  // Solo para la e2e: con emuladores, el transporte en uso queda en `data-transport`.
  const exposeTransport = import.meta.env.VITE_USE_EMULATORS === 'true'

  /** Última vez que se actualizó el indicador de conexión (como mucho 2 veces por segundo). */
  let netShownAt = -Infinity
  function showNet(v: View) {
    const now = performance.now()
    if (now - netShownAt < NET_REFRESH_MS) return
    netShownAt = now
    const ms = v.rttMs === null ? null : Math.round(v.rttMs)
    netInfo.textContent = `${v.transport === 'p2p' && session.net.route?.() === 'turn' ? 'TURN' : TRANSPORT_NAME[v.transport]} · ${ms === null ? '—' : ms} ms`
    netInfo.classList.toggle('ah-net-warn', ms !== null && ms >= NET_WARN_MS && ms < NET_BAD_MS)
    netInfo.classList.toggle('ah-net-bad', ms !== null && ms >= NET_BAD_MS)
  }

  function onFrame(v: View) {
    if (destroyed) return
    setScore(v.world.score[mySide], v.world.score[rival])
    wait.hidden = !v.waiting
    if (exposeTransport) root.dataset.transport = v.transport
    if (!practice) showNet(v)
    table?.draw(v)
  }

  const controller = practice ? practice(toWorld, onFrame) : startAirHockey(session, toWorld, onFrame)

  // ---- Phaser, de forma diferida ----
  // Con la mesa dibujada, el controlador empieza a saludar al rival (y a contar la pausa de salida).
  loading
    .then(([Phaser, { createTableRenderer }]) => {
      if (destroyed) return
      stage.replaceChildren()
      table = createTableRenderer(
        Phaser,
        stage,
        mySide,
        () => {
          if (!destroyed) controller.ready()
        },
        landscape,
      )
    })
    .catch((err) => {
      console.error('air hockey: no se pudo cargar la mesa', err)
      if (destroyed) return
      stage.replaceChildren(el('p', 'ah-loading', 'No se ha podido cargar la mesa. Recarga la página.'))
    })

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      controller.stop()
      resize?.disconnect()
      container.removeEventListener('pointerdown', notePointer)
      container.removeEventListener('pointermove', notePointer)
      table?.destroy()
      table = null
      root.remove()
    },
  }
}

export const airhockeyModule: GameModule = {
  id: 'airhockey',
  name: 'Air hockey',
  mode: 'realtime',
  preload: loadPhaser,
  mount: (container, session) => mountAirHockey(container, session),
  practice: (container, session) =>
    mountAirHockey(container, practiceMatchSession('airhockey', session, 'Máquina'), (toWorld, onFrame) =>
      startAirHockeyPractice(session.input, toWorld, onFrame),
    ),
  immersive: true,
}
