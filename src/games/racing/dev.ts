/**
 * Banco de pruebas local (dev/racing.html): los dos coches a la vez, sin red.
 * Anfitrión: WASD y Espacio (freno de mano). Invitado: flechas e Intro (freno de mano).
 * `?circuito=monaco` (indianapolis, monaco, amorebieta, rovaniemi, alonso, random) elige el circuito.
 *
 * Con `?partida`, solo se ve el juego del anfitrión dentro de la pantalla de partida a
 * pantalla completa (ui/dev-match.ts), para medir cuánto sitio tiene en un móvil. El invitado juega en un juego oculto.
 */
import type { InputAction, InputSource } from '../../core/contracts'
import { createLocalSession } from '../local-session'
import { mountDevMatch } from '../../ui/dev-match'
import '../../ui/fonts.css'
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

if (matchMode) {
  mountDevMatch(app, 'Carreras')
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
