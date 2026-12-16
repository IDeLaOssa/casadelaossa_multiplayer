import { signInWithGoogle } from '../../core/auth'
import { h, type Cleanup } from '../dom'
import { googleIcon, signInErrorMessage } from './sign-in-helpers'

/** Correo fuera de la lista blanca. La sesión ya está cerrada (watchSession lo hace). */
export function render(container: HTMLElement, params: { email: string }): Cleanup {
  const status = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' })
  const button = h('button', { class: 'btn-amber btn-google', type: 'button' }, googleIcon(), 'Usar otra cuenta')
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
  const account = params.email || 'este correo'
  container.replaceChildren(
    h(
      'main',
      { class: 'screen screen-notice pitch' },
      h(
        'div',
        { class: 'notice-card board' },
        h('h1', {}, 'Sin acceso'),
        h('p', { class: 'lede' }, `Tu cuenta (${account}) no tiene acceso. Pide al administrador que te añada.`),
        h('div', { class: 'login-actions' }, button, status),
      ),
    ),
  )
  button.focus()
  return () => {}
}
