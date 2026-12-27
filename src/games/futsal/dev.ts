/**
 * Banco de pruebas local (dev/futsal.html): los dos campos a la vez, sin red.
 * Anfitrión: WASD, Espacio (chutar, mantener para cargar), Mayús izq. (regate), Q (robar).
 * Invitado: flechas, Intro (chutar), «.» (regate), «-» (robar). En pantalla táctil, cada
 * campo tiene además su pad. Los campos se ven en horizontal: cada uno ve su portería a la
 * izquierda, así que D / → ataca hacia la derecha y W / ↑ sube en pantalla.
 *
 * Con `?partida`, solo se ve el campo del anfitrión dentro de la pantalla de partida a
 * pantalla completa (ui/dev-match.ts), para medir cuánto sitio tiene en un móvil. El invitado juega en un campo oculto.
 */
import type { InputAction, InputSource } from '../../core/contracts'
import { createLocalSession } from '../local-session'
import { mountDevMatch } from '../../ui/dev-match'
import '../../ui/fonts.css'
import '../../ui/styles.css'
import { futsalModule } from './index'

type KeyMap = { up: string; down: string; left: string; right: string; shoot: string; dribble: string; steal: string }
const KEYS: Record<'host' | 'guest', KeyMap> = {
  host: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', shoot: 'Space', dribble: 'ShiftLeft', steal: 'KeyQ' },
  guest: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shoot: 'Enter', dribble: 'Period', steal: 'Slash' },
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
        case 'action1': return on(k.shoot)
        case 'dribble': return on(k.dribble)
        case 'steal': return on(k.steal)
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
const matchMode = new URLSearchParams(location.search).has('partida')

if (matchMode) {
  mountDevMatch(app, 'Fútbol sala')
  app.insertAdjacentHTML('beforeend', '<select id="keeper" hidden><option value="normal" selected>Normales</option></select>')
} else {
  app.innerHTML = `
  <h1 class="dev-title">Fútbol sala · banco de pruebas local</h1>
  <p class="dev-help">Anfitrión: WASD, Espacio, Mayús izq., Q · Invitado: flechas, Intro, «.», «-» · Cada uno ataca hacia la derecha (D / →) · <a href="?partida">Ver dentro de la pantalla de partida</a></p>
  <label class="dev-keeper">Porteros
    <select id="keeper">
      <option value="normal" selected>Normales</option>
      <option value="facil">Fáciles</option>
      <option value="dificil">Difíciles</option>
    </select>
  </label>
  <div class="dev-boards">
    <section aria-label="Campo del anfitrión"><h2>Anfitrión</h2><div class="dev-pitch" id="host"></div></section>
    <section aria-label="Campo del invitado"><h2>Invitado</h2><div class="dev-pitch" id="guest"></div></section>
  </div>
  <h2>Resultados de finish()</h2>
  <ol id="log" aria-live="polite"></ol>
  <button type="button" id="restart">Nuevo partido</button>
`
}
const log = document.getElementById('log')!
const keeper = document.getElementById('keeper') as HTMLSelectElement

let cleanups: (() => void)[] = []
function start() {
  cleanups.forEach((c) => c())
  log.replaceChildren()
  const pair = createLocalSession(futsalModule, {
    hostName: 'Ana',
    guestName: 'Beto',
    options: { keeper: keeper.value },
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
    const game = futsalModule.mount(el, { ...pair[side], input })
    return () => {
      game.destroy()
      input.destroy()
      pair[side].net.close()
    }
  })
}
document.getElementById('restart')!.addEventListener('click', start)
keeper.addEventListener('change', start)
start()
