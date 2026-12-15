/** Banco de pruebas local (dev/chess.html): los dos tableros a la vez, sin red. */
import { createLocalSession } from '../local-session'
import { chessModule } from './index'

const app = document.getElementById('app')!
app.innerHTML = `
  <h1 class="dev-title">Ajedrez · banco de pruebas local</h1>
  <div class="dev-boards">
    <section aria-label="Tablero de blancas"><h2>Anfitrión (blancas)</h2><div id="host"></div></section>
    <section aria-label="Tablero de negras"><h2>Invitado (negras)</h2><div id="guest"></div></section>
  </div>
  <h2>Resultados de finish()</h2>
  <ol id="log" aria-live="polite"></ol>
  <button type="button" id="restart">Nueva partida</button>
`
const log = document.getElementById('log')!

let instances: { destroy(): void }[] = []
function start() {
  instances.forEach((i) => i.destroy())
  log.replaceChildren()
  const pair = createLocalSession(chessModule, {
    hostName: 'Ana',
    guestName: 'Beto',
    onFinish(side, result) {
      const li = document.createElement('li')
      li.dataset.side = side
      li.textContent = `${side}: ${JSON.stringify(result)}`
      log.append(li)
    },
  })
  instances = [
    chessModule.mount(document.getElementById('host')!, pair.host),
    chessModule.mount(document.getElementById('guest')!, pair.guest),
  ]
}
document.getElementById('restart')!.addEventListener('click', start)
start()
