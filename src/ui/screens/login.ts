import { signInWithGoogle } from '../../core/auth'
import type { Avatar } from '../../core/types'
import { drawAvatar } from '../../shared/avatar/draw'
import { prepareCanvas } from '../avatar-canvas'
import { h, type Cleanup } from '../dom'
import { devSignInForm } from './dev-sign-in'
import { googleIcon, signInErrorMessage } from './sign-in-helpers'

/** Plantilla de la portada: cinco jugadores de la casa en el campo. */
const LINEUP: Avatar[] = [
  { skin: 1, hair: 4, hairColor: '#c2461f', shirt: '#2bb5c9', shorts: '#2a2d34', number: 7, shoes: 3 },
  { skin: 4, hair: 3, hairColor: '#1f1a17', shirt: '#f4c430', shorts: '#1d3557', number: 23, shoes: 2 },
  { skin: 2, hair: 2, hairColor: '#4b2e1e', shirt: '#e63946', shorts: '#f4f1e8', number: 10, shoes: 1 },
  { skin: 0, hair: 5, hairColor: '#e0b04a', shirt: '#7b4fd6', shorts: '#f4f1e8', number: 4, shoes: 0 },
  { skin: 5, hair: 1, hairColor: '#9aa1aa', shirt: '#3fae5a', shorts: '#2a2d34', number: 99, shoes: 2 },
]

function paintLineup(canvas: HTMLCanvasElement): void {
  const width = canvas.parentElement?.clientWidth || 480
  const size = Math.max(72, Math.min(132, width / 3.6))
  const height = Math.round(size * 1.02)
  const ctx = prepareCanvas(canvas, width, height)
  if (!ctx) return
  const step = Math.min(size * 0.78, (width - size) / (LINEUP.length - 1))
  const total = step * (LINEUP.length - 1) + size
  const x0 = (width - total) / 2
  // los del centro, un poco delante (más grandes y más abajo)
  const order = [0, 4, 1, 3, 2]
  for (const i of order) {
    const front = i === 2 ? 1 : i === 1 || i === 3 ? 0.6 : 0.2
    const s = size * (0.86 + 0.14 * front)
    drawAvatar(ctx, LINEUP[i], x0 + step * i + (size - s) / 2, height - s, s)
  }
}

export function render(container: HTMLElement): Cleanup {
  const status = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' })
  const button = h('button', { class: 'btn-amber btn-google', type: 'button' }, googleIcon(), 'Entrar con Google')
  const lineup = h('canvas', { class: 'login-lineup', role: 'img', 'aria-label': 'Cinco jugadores de la casa con sus camisetas' })

  button.addEventListener('click', async () => {
    button.disabled = true
    status.textContent = ''
    try {
      await signInWithGoogle()
    } catch (err) {
      status.textContent = signInErrorMessage(err)
    } finally {
      button.disabled = false
    }
  })

  const screen = h(
    'main',
    { class: 'screen screen-login pitch' },
    h(
      'div',
      { class: 'login-card panel' },
      h('h1', { class: 'login-title' }, h('span', {}, 'Casa de la Ossa'), h('span', { class: 'login-sub' }, 'Minijuegos')),
      h('p', { class: 'lede' }, 'Reta a tus amigos a partidas 1 contra 1, juega online y sube en el ranking.'),
      h('div', { class: 'login-pitch' }, lineup),
      h('div', { class: 'login-actions' }, button, status),
      h('p', { class: 'fine' }, 'Solo pueden entrar las cuentas de la lista de la casa.'),
    ),
  )
  if (import.meta.env.VITE_USE_EMULATORS === 'true') {
    screen.querySelector('.login-actions')?.append(devSignInForm())
  }
  container.replaceChildren(screen)

  const repaint = (): void => paintLineup(lineup)
  repaint()
  window.addEventListener('resize', repaint)
  return () => window.removeEventListener('resize', repaint)
}
