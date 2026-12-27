import type { GameInstance, GameModule, InputSource, MatchSession } from '../../core/contracts'
import { mergeInputs } from '../court/touch'
import { HELP_MS, netLevel, netText } from '../court/hud'
import { practiceMatchSession } from '../court/practice'
import { raceLaps } from './config'
import { startRacing, type RcView } from './controller'
import { loadGhostOn, saveGhostOn, type LapNews } from './ghost'
import { createMinimap } from './minimap'
import { startRacingPractice, type PracticeRcView } from './practice'
import { circuitOption } from './preview'
import { bestLast, formatGap, formatRaceTime, lapTimes, raceScoreFits } from './race'
import type { RaceRenderer } from './render'
import { createRacePad } from './touch'
import { resolveCircuit, trackById, type CircuitId } from './tracks'
import './racing.css'

/** Carga Phaser cuanto antes; el navegador reutiliza la misma promesa del módulo. */
const loadPhaser = () => import('phaser')

/** El indicador de conexión se refresca como mucho cada tanto (ms). */
const NET_REFRESH_MS = 500
/** La diferencia de la vuelta (y «¡Mejor vuelta!») se queda en el HUD este tiempo (ms). */
const NEWS_SHOW_MS = 4000
/** «¡YA!» se queda en pantalla este tiempo tras la salida (ms). */
const GO_SHOW_MS = 800

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Solo toca el DOM si cambia (se llama en cada fotograma). */
function setText(e: HTMLElement, text: string): void {
  if (e.textContent !== text) e.textContent = text
}

function setHidden(e: HTMLElement, hidden: boolean): void {
  if (e.hidden !== hidden) e.hidden = hidden
}

export { formatGap }

const newsText = (n: LapNews) => `${n.record ? '¡Mejor vuelta!' : 'Vuelta'} ${formatGap(n.diffMs!)}`

/** En el entrenamiento, el bucle local que sustituye al controlador de la partida. */
type PracticeStart = (
  input: InputSource,
  circuit: CircuitId,
  onFrame: (v: PracticeRcView) => void,
  autoThrottle: () => boolean,
) => { ready(): void; stop(): void }

export function mountRacing(container: HTMLElement, session: MatchSession, practice?: PracticeStart): GameInstance {
  // Lo primero: pedir Phaser y la capa de dibujo, en paralelo con el montaje del DOM.
  const loading = Promise.all([loadPhaser(), import('./render')])
  // Las opciones de la sesión llegan sin resolver: «Al azar» se concreta aquí con el matchId.
  const circuit = resolveCircuit(session.options.circuit, session.matchId)
  const track = trackById(circuit)
  let destroyed = false
  let renderer: RaceRenderer | null = null

  // ---- DOM ----
  const root = el('div', 'rc-root')
  root.dataset.theme = track.theme
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', `Carrera en ${track.name}`)
  const box = el('div', 'rc-box')
  const stage = el('div', 'rc-stage')
  stage.append(el('p', 'rc-loading', 'Cargando el circuito…'))

  // HUD arriba a la izquierda: vuelta y tiempo; posición y diferencia; los nombres por orden; conexión.
  const hud = el('div', 'rc-hud')
  const lap = el('span', 'rc-lap', `Vuelta 1/${raceLaps()}`)
  const time = el('span', 'rc-time', formatRaceTime(0))
  const pos = el('span', 'rc-pos', '1.º')
  const gap = el('span', 'rc-gap')
  gap.hidden = true
  const best = el('p', 'rc-best', 'Mejor — · Última —')
  const row1 = el('div', 'rc-hud-row')
  row1.append(lap, time)
  const row2 = el('div', 'rc-hud-row')
  row2.append(pos, gap)
  const names = el('ol', 'rc-names')
  const nameRow = (side: string, name: string, cls: string) => {
    const li = el('li', `rc-name ${cls}`)
    li.dataset.side = side
    const text = el('span', 'rc-name-text', name)
    text.dataset.player = side === mySide ? 'me' : 'opponent'
    li.append(el('span', 'rc-dot'), text)
    return li
  }
  const mySide = session.isHost ? 'host' : 'guest'
  const rivalSide = session.isHost ? 'guest' : 'host'
  const nameEls: Record<string, HTMLLIElement> = {
    [mySide]: nameRow(mySide, session.me.name, 'rc-me'),
    [rivalSide]: nameRow(rivalSide, session.opponent.name, 'rc-rival'),
  }
  names.append(nameEls[mySide]!, nameEls[rivalSide]!)
  // Sin aria-live: cambia a menudo y no debe interrumpir al lector de pantalla.
  const net = el('p', 'rc-net', '— ms')
  // Fantasma de la mejor vuelta: se apaga desde el menú de mandos (táctil) o este botón (ratón).
  let ghostOn = loadGhostOn()
  const ghostBtn = el('button', 'rc-ghost-btn')
  ghostBtn.type = 'button'
  const paintGhostBtn = () => {
    ghostBtn.textContent = `Fantasma: ${ghostOn ? 'sí' : 'no'}`
    ghostBtn.setAttribute('aria-pressed', String(ghostOn))
  }
  const ghostSwitch = {
    on: () => ghostOn,
    toggle: () => {
      ghostOn = !ghostOn
      saveGhostOn(ghostOn)
      paintGhostBtn()
    },
  }
  ghostBtn.addEventListener('click', ghostSwitch.toggle)
  // Sin quedarse con el foco: Espacio es el freno de mano.
  ghostBtn.addEventListener('mousedown', (e) => e.preventDefault())
  paintGhostBtn()
  // Entrenando no hay posición ni rival: el récord del circuito y que se vea que es un entrenamiento.
  const record = el('span', 'rc-record')
  if (practice) {
    row2.replaceChildren(record)
    hud.append(row1, row2, best, el('p', 'rc-practice', 'Entrenamiento'), ghostBtn)
  } else hud.append(row1, row2, best, names, net, ghostBtn)

  const minimap = createMinimap(track)
  const countdown = el('div', 'rc-countdown')
  countdown.setAttribute('aria-live', 'polite')
  countdown.hidden = true
  const wait = el('p', 'rc-wait', 'Esperando al rival…')
  wait.setAttribute('role', 'status')
  wait.hidden = true
  const result = el('div', 'rc-result')
  result.setAttribute('role', 'status')
  result.hidden = true
  box.append(stage, hud, minimap.el, countdown, wait, result)

  // Controles, en un rótulo sobre el juego durante los primeros segundos: el de teclado en
  // escritorio y el táctil en el móvil (CSS).
  const help = el('p', 'rc-help')
  help.append(
    el('span', 'rc-help-keys', 'Acelerar: W o ↑ · Frenar: S o ↓ · Girar: A/D o ←/→ · Derrapar: Espacio (freno de mano)'),
    el('span', 'rc-help-touch', 'Acelera solo en cuanto tocas los mandos'),
  )
  // El joystick apunta a una dirección de la pantalla: necesita saber hacia dónde mira mi coche.
  let myCar: RcView['me']['car'] | null = null
  const pad = createRacePad({ car: () => myCar, ghost: ghostSwitch })
  root.append(box, help, pad.el)
  container.append(root)
  const helpTimer = setTimeout(() => (help.hidden = true), HELP_MS)
  // Un clic o un toque en el juego no es el freno de mano (botón 0 del ratón = action1).
  const onDown = (e: PointerEvent) => e.stopPropagation()
  root.addEventListener('pointerdown', onDown)

  let netAt = -Infinity
  function showNet(v: RcView) {
    const now = performance.now()
    if (now - netAt < NET_REFRESH_MS) return
    netAt = now
    setText(net, netText(v.transport, session.net.route?.() ?? null, v.rttMs))
    net.dataset.level = netLevel(v.rttMs)
  }

  let newsId = 0
  let newsUntil = 0
  /** La línea de «Mejor · Última» la ocupa unos segundos la diferencia de la vuelta recién cerrada. */
  function showBest(v: RcView) {
    const now = performance.now()
    const n = v.lapNews
    if (n && n.id !== newsId) {
      newsId = n.id
      if (n.diffMs !== null) {
        newsUntil = now + NEWS_SHOW_MS
        setText(best, newsText(n))
        best.dataset.news = n.record ? 'record' : n.diffMs > 0 ? 'slow' : 'fast'
      }
    }
    if (now < newsUntil) return
    delete best.dataset.news
    const bl = bestLast(lapTimes(v.me.progress, v.track))
    setText(best, bl ? `Mejor ${formatRaceTime(bl.best)} · Última ${formatRaceTime(bl.last)}` : 'Mejor — · Última —')
  }

  let resultKey = ''
  function showResult(v: RcView) {
    const over = v.phase === 'over' && v.result !== null
    const show = over || v.phase === 'finished'
    setHidden(result, !show)
    if (!show) return
    const racers = [v.me, ...v.rivals]
    const key = `${v.phase}|${v.result?.winner}|${racers.map((r) => v.finishTimes[r.side]).join(',')}`
    if (key === resultKey) return
    resultKey = key
    const title = !over ? '¡Meta!' : v.result!.winner === 'draw' ? 'Empate' : v.result!.winner === v.me.side ? '¡Has ganado!' : 'Has perdido'
    const lines: HTMLElement[] = [el('p', 'rc-result-title', title)]
    if (!over) {
      lines.push(el('p', 'rc-result-line', `Tu tiempo: ${formatRaceTime(v.raceMs)}`))
      const rival = v.rivals.find((r) => v.finishTimes[r.side] === null)
      if (rival) lines.push(el('p', 'rc-result-wait', `Esperando a ${rival.name}…`))
    } else {
      for (const r of racers) {
        const t = v.finishTimes[r.side]
        const p = el('p', `rc-result-line ${r === v.me ? 'rc-me' : 'rc-rival'}`)
        p.append(el('span', 'rc-result-name', r.name), el('span', 'rc-result-time', t === null || t === undefined ? 'Sin terminar' : formatRaceTime(t)))
        lines.push(p)
      }
    }
    result.replaceChildren(...lines)
  }

  // Solo para la e2e: con emuladores, el transporte en uso queda en `data-transport` y la
  // última vista en `window.__rcView`.
  const expose = import.meta.env.VITE_USE_EMULATORS === 'true'

  /** Posición, distancia y orden: solo en la carrera. */
  function showRivals(v: RcView) {
    const place = v.order.indexOf(v.me.side)
    setText(pos, `${place < 0 ? 1 : place + 1}.º`)
    const showGap = v.gapMs !== null && (v.phase === 'racing' || v.phase === 'finished' || v.phase === 'over')
    setHidden(gap, !showGap)
    if (showGap) setText(gap, formatGap(v.gapMs!))
    gap.dataset.sign = (v.gapMs ?? 0) > 0 ? 'behind' : 'ahead'
    // Nombres en el orden de la carrera.
    v.order.forEach((side, i) => {
      const li = nameEls[side]
      if (li && names.children[i] !== li) names.insertBefore(li, names.children[i] ?? null)
    })
  }

  function onFrame(v: RcView) {
    if (destroyed) return
    myCar = v.me.car
    const p = v.me.progress
    if (practice) {
      const { lapMs, recordMs } = v as PracticeRcView
      setText(lap, `Vuelta ${p.lap + 1}`)
      setText(time, formatRaceTime(lapMs))
      setText(record, recordMs === null ? 'Sin récord' : `Récord ${formatRaceTime(recordMs)}`)
    } else {
      setText(lap, `Vuelta ${Math.min(v.laps, p.lap + 1)}/${v.laps}`)
      setText(time, formatRaceTime(v.raceMs))
    }
    showBest(v)
    if (!practice) showRivals(v)
    // Cuenta atrás «3·2·1» y «¡YA!» al salir.
    const cd = v.phase === 'countdown' ? String(Math.max(1, Math.ceil(v.countdownMs / 1000))) : v.phase === 'racing' && v.raceMs < GO_SHOW_MS ? '¡YA!' : ''
    setHidden(countdown, cd === '')
    if (cd) setText(countdown, cd)
    countdown.classList.toggle('rc-go', cd === '¡YA!')
    // Antes de la salida el aviso va centrado; en plena carrera es una tira pequeña arriba.
    setHidden(wait, practice !== undefined || (v.phase !== 'waiting' && !v.rivalSilent))
    wait.classList.toggle('rc-wait-race', v.phase !== 'waiting')
    showResult(v)
    if (!practice) showNet(v)
    minimap.draw(v.me.car, v.rivals.map((r) => r.car))
    if (expose) {
      root.dataset.transport = v.transport
      ;(window as unknown as { __rcView?: RcView }).__rcView = v
    }
    renderer?.draw(ghostOn ? v : { ...v, ghost: null })
  }

  // El controlador lee la entrada de la partida (teclado) sumada al pad táctil; con el pad en
  // uso, se acelera solo mientras no se frena.
  const input = mergeInputs(session.input, pad)
  const autoThrottle = () => pad.active()
  const controller = practice
    ? practice(input, circuit, onFrame, autoThrottle)
    : startRacing({ ...session, input }, circuit, onFrame, undefined, { autoThrottle })

  // ---- Phaser, de forma diferida ----
  // Con el circuito dibujado, el controlador empieza a saludar al rival.
  loading
    .then(([Phaser, { createRaceRenderer }]) => {
      if (destroyed) return
      stage.replaceChildren()
      renderer = createRaceRenderer(
        Phaser,
        stage,
        track,
        () => {
          if (!destroyed) controller.ready()
        },
        { mine: session.me.avatar, rival: session.opponent.avatar },
      )
    })
    .catch((err) => {
      console.error('carreras: no se pudo cargar el circuito', err)
      if (destroyed) return
      stage.replaceChildren(el('p', 'rc-loading', 'No se ha podido cargar el circuito. Recarga la página.'))
    })

  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      controller.stop()
      clearTimeout(helpTimer)
      // Solo el pad: la entrada de la sesión es de quien la creó.
      pad.destroy()
      renderer?.destroy()
      renderer = null
      root.removeEventListener('pointerdown', onDown)
      if (expose) delete (window as unknown as { __rcView?: RcView }).__rcView
      root.remove()
    },
  }
}

export const racingModule: GameModule = {
  id: 'racing',
  name: 'Carreras',
  mode: 'realtime',
  options: [circuitOption],
  resolveOptions: (options, matchId) => ({ ...options, circuit: resolveCircuit(options.circuit, matchId) }),
  preload: loadPhaser,
  mount: (container, session) => mountRacing(container, session),
  practice: (container, session) =>
    mountRacing(container, practiceMatchSession('racing', session, ''), (input, circuit, onFrame, autoThrottle) =>
      startRacingPractice(input, circuit, onFrame, undefined, { autoThrottle }),
    ),
  immersive: true,
  checkScore: raceScoreFits,
}
