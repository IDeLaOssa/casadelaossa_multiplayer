import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth'
import { getDefaultFirebase } from '../../core/firebase'
import { h } from '../dom'

/**
 * Solo con VITE_USE_EMULATORS=true: entrar con un correo cualquiera en el
 * emulador de Auth (acepta un id token JSON sin firmar). Quien lo usa lo
 * protege con `if (import.meta.env.VITE_USE_EMULATORS === 'true')` para que
 * el build de producción lo elimine.
 */
export function devSignInForm(): HTMLElement {
  const email = h('input', { type: 'email', class: 'text-input', name: 'email', placeholder: 'ana@test.com', required: true, 'aria-label': 'Correo de prueba' })
  const status = h('p', { class: 'form-status', role: 'status' })
  const submit = h('button', { class: 'btn btn-ghost', type: 'submit' }, 'Entrar de prueba (emulador)')
  const form = h('form', { class: 'dev-sign-in' }, email, submit, status)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const mail = email.value.trim().toLowerCase()
    if (!mail) return
    submit.disabled = true
    status.textContent = ''
    try {
      const token = JSON.stringify({ sub: `dev-${mail}`, email: mail, email_verified: true, name: mail.split('@')[0] })
      await signInWithCredential(getDefaultFirebase().auth, GoogleAuthProvider.credential(token))
    } catch (err) {
      console.error('entrada de prueba', err)
      status.textContent = 'No se ha podido entrar en el emulador.'
    } finally {
      submit.disabled = false
    }
  })
  return form
}
