/**
 * Banco de pruebas local (dev/racing.html): los dos coches a la vez, sin red.
 * Anfitrión: WASD y Espacio (freno de mano). Invitado: flechas e Intro (freno de mano).
 * `?circuito=monaco` (indianapolis, monaco, amorebieta, rovaniemi, alonso, random) elige el circuito.
 *
 * Con `?partida`, solo se ve el juego del anfitrión dentro de una copia de la cabecera de la
 * app y de la pantalla de partida (mismas clases y CSS que src/ui/app.ts y screens/match.ts),
 * para medir cuánto sitio le queda en un móvil. El invitado juega en un juego oculto.
 */
import type { InputAction, InputSource } from '../../core/contracts'
import { createLocalSession } from '../local-session'
import { avatarThumb } from '../../ui/components/avatar-thumb'
import '@fontsource/anton/400.css'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/700.css'
import '../../ui/styles.css'
import { racingModule } from './index'
import { CIRCUIT_IDS, TRACKS } from './tracks'

type KeyMap = { up: string; down: string; left: string; right: string; handbrake: string }
const KEYS: Record<'host' | 'guest', KeyMap> = {
  host: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', handbrake: 'Space' },
  guest: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', handbrake: 'Enter' },
}

/** Teclado de un solo jugador: cada lado tiene sus teclas, para jugar los dos en el mismo equipo. */
function keyInput(k: KeyMap): InputSource {
  const down = new Set<string>()
  const used = new Set(Object.values(k))
  const onDown = (e: KeyboardEvent) => {
    if (!used.has(e.code)) return
    e.preventDefault()
    down.add(e.code)
  }
  const onUp = (e: KeyboardEvent) => { down.delete(e.code) }
  const onBlur = () => down.clear()
  window.addEventListener('keydown', onDown)
  window.addEventListener('keyup', onUp)
  window.addEventListener('blur', onBlur)
  const on = (c: string) => (down.has(c) ? 1 : 0)
  return {
    get(a: InputAction) {
      switch (a) {
        case 'moveX': return on(k.right) - on(k.left)
        case 'moveY': return on(k.down) - on(k.up)
        case 'action1': return on(k.handbrake)
        default: return 0
      }
    },
    destroy() {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
      down.clear()
    },
  }
}

const app = document.getElementById('app')!
const params = new URLSearchParams(location.search)
const matchMode = params.has('partida')
const circuit = params.get('circuito') ?? 'indianapolis'

const card = (name: string, side: 'me' | 'opponent', elo: number): HTMLElement => {
  const box = document.createElement('div')
  box.className = `match-player match-${side}`
  const text = document.createElement('div')
  text.className = 'match-player-text'
  text.innerHTML = `<span class="match-player-name">${name}</span><span class="match-player-elo">${elo} ELO</span>`
  box.append(avatarThumb({ name, avatar: null }, 48), text)
  return box
}

if (matchMode) {
  document.body.classList.add('dev-match')
  app.innerHTML = `
    <header class="app-header">
      <span class="back-slot"></span>
      <a class="brand" href="#">CASA DE LA <span class="brand-accent">OSSA</span></a>
      <span class="elo-chip">ANA · 1220</span>
      <span class="admin-slot"></span>
      <button class="btn btn-small btn-ghost" type="button">Salir</button>
    </header>
    <div class="app-outlet">
      <main class="screen screen-match">
        <div class="match-head"></div>
        <div class="match-stage" id="host"></div>
      </main>
    </div>
    <div class="dev-hidden" aria-hidden="true"><div id="guest"></div></div>
    <ol id="log" hidden></ol>
    <button type="button" id="restart" hidden>Nueva carrera</button>
  `
  const vs = document.createElement('div')
  vs.className = 'match-vs'
  vs.innerHTML = '<span class="match-game">Carreras</span><span class="vs vs-blink">VS</span><button class="btn btn-ghost btn-small btn-leave" type="button">Abandonar</button>'
  app.querySelector('.match-head')!.append(card('Ana', 'me', 1220), vs, card('Beto', 'opponent', 1180))
} else {
  const links = [...CIRCUIT_IDS, 'random']
    .map((id) => `<a href="?circuito=${id}"${id === circuit ? ' aria-current="page"' : ''}>${id === 'random' ? 'Al azar' : TRACKS[id as keyof typeof TRACKS].name}</a>`)
    .join(' · ')
  app.innerHTML = `
  <h1 class="dev-title">Carreras · banco de pruebas local</h1>
  <p class="dev-help">Anfitrión: WASD y Espacio (freno de mano) · Invitado: flechas e Intro · Circuito: ${links} · <a href="?partida&circuito=${circuit}">Ver dentro de la pantalla de partida</a></p>
  <div class="dev-boards">
    <section aria-label="Juego del anfitrión"><h2>Anfitrión</h2><div id="host"></div></section>
    <section aria-label="Juego del invitado"><h2>Invitado</h2><div id="guest"></div></section>
  </div>
  <h2>Resultados de finish()</h2>
  <ol id="log" aria-live="polite"></ol>
  <button type="button" id="restart">Nueva carrera</button>
`
}
const log = document.getElementById('log')!

let cleanups: (() => void)[] = []
function start() {
  cleanups.forEach((c) => c())
  log.replaceChildren()
  const pair = createLocalSession(racingModule, {
    hostName: 'Ana',
    guestName: 'Beto',
    options: { circuit },
    onFinish(side, result) {
      const li = document.createElement('li')
      li.dataset.side = side
      li.textContent = `${side}: ${JSON.stringify(result)}`
      log.append(li)
    },
  })
  cleanups = (['host', 'guest'] as const).map((side) => {
    const el = document.getElementById(side)!
    const input = keyInput(KEYS[side])
    const game = racingModule.mount(el, { ...pair[side], input })
    return () => {
      game.destroy()
      input.destroy()
      pair[side].net.close()
    }
  })
}
document.getElementById('restart')!.addEventListener('click', start)
start()
