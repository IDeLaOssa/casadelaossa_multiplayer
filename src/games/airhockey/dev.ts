/**
 * Banco de pruebas local (dev/airhockey.html): las dos mesas a la vez, sin red.
 * Cada mesa lee el ratón que pasa por encima de ella: el anfitrión se mueve en
 * la de la izquierda y el invitado en la de la derecha (o se queda quieto).
 */
import { createKeyboardMouseInput } from '../../input/keyboard-mouse'
import { createLocalSession } from '../local-session'
import { mountDevMatch } from '../../ui/dev-match'
import '../../ui/fonts.css'
import '../../ui/styles.css'
import { airhockeyModule } from './index'

const app = document.getElementById('app')!
if (new URLSearchParams(location.search).has('partida')) {
  mountDevMatch(app, 'Air hockey')
} else {
  app.innerHTML = `
  <h1 class="dev-title">Air hockey · banco de pruebas local</h1>
  <div class="dev-boards">
    <section aria-label="Mesa del anfitrión"><h2>Anfitrión</h2><div class="table" id="host"></div></section>
    <section aria-label="Mesa del invitado"><h2>Invitado</h2><div class="table" id="guest"></div></section>
  </div>
  <h2>Resultados de finish()</h2>
  <ol id="log" aria-live="polite"></ol>
  <button type="button" id="restart">Nueva partida</button>
`
}
const log = document.getElementById('log')!

let cleanups: (() => void)[] = []
function start() {
  cleanups.forEach((c) => c())
  log.replaceChildren()
  const pair = createLocalSession(airhockeyModule, {
    hostName: 'Ana',
    guestName: 'Beto',
    onFinish(side, result) {
      const li = document.createElement('li')
      li.dataset.side = side
      li.textContent = `${side}: ${JSON.stringify(result)}`
      log.append(li)
    },
  })
  cleanups = (['host', 'guest'] as const).map((side) => {
    const el = document.getElementById(side)!
    const input = createKeyboardMouseInput(el)
    const game = airhockeyModule.mount(el, { ...pair[side], input })
    return () => {
      game.destroy()
      input.destroy()
      pair[side].net.close()
    }
  })
}
document.getElementById('restart')!.addEventListener('click', start)
start()
