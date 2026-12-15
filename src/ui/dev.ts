/**
 * Banco de pruebas de pantallas, solo para `npm run dev` (dev/ui.html no está
 * en las entradas del build). Monta una pantalla sin pasar por Firebase:
 *   /casadelaossa_multiplayer/dev/ui.html?screen=login|avatar|denied|error|lobby|gallery
 */
import './styles.css'
import { AVATAR_OPTIONS } from '../shared/avatar/model'
import { avatarCanvas } from './avatar-canvas'
import { h } from './dom'
import * as avatarEditor from './screens/avatar-editor'
import * as denied from './screens/denied'
import * as lobby from './screens/lobby'
import * as login from './screens/login'
import * as sessionError from './screens/session-error'

const root = document.querySelector<HTMLDivElement>('#app')!
const outlet = h('div', { class: 'app-outlet' })
root.replaceChildren(outlet)
const screen = new URLSearchParams(location.search).get('screen') ?? 'login'

switch (screen) {
  case 'avatar':
    avatarEditor.render(outlet, {
      onConfirm: async (avatar) => {
        await new Promise((r) => setTimeout(r, 400))
        console.log('avatar confirmado', JSON.stringify(avatar))
      },
    })
    break
  case 'denied':
    denied.render(outlet, { email: 'alguien@example.com' })
    break
  case 'error':
    sessionError.render(outlet, { message: 'Failed to get document because the client is offline.', onSignOut: () => {} })
    break
  case 'lobby':
    lobby.render(outlet, { onSignOut: async () => {} })
    break
  case 'gallery':
    // Los 6 peinados y las 4 zapatillas a 48, 96 y 160 px.
    for (const size of [48, 96, 160]) {
      const row = h('div', { style: 'display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:16px' })
      for (let i = 0; i < 6; i++) {
        row.append(
          avatarCanvas(
            {
              skin: i as 0, hair: i as 0, hairColor: AVATAR_OPTIONS.hairColors[i + 1],
              shirt: AVATAR_OPTIONS.shirts[i * 2], shorts: AVATAR_OPTIONS.shorts[i], number: [7, 10, 23, 4, 99, 1][i], shoes: (i % 4) as 0,
            },
            size,
          ),
        )
      }
      outlet.append(row)
    }
    break
  default:
    login.render(outlet)
}
