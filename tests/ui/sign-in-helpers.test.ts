import { describe, expect, it } from 'vitest'
import { signInErrorMessage } from '../../src/ui/screens/sign-in-helpers'

const err = (code: string) => Object.assign(new Error(code), { code })

describe('signInErrorMessage', () => {
  it('dominio no autorizado: mensaje específico para el dueño', () => {
    expect(signInErrorMessage(err('auth/unauthorized-domain'))).toBe(
      'Esta web no está autorizada para entrar con Google. El administrador debe añadir este dominio en Firebase (Authentication → Configuración → Dominios autorizados).',
    )
  })
  it('ventana emergente bloqueada', () => {
    expect(signInErrorMessage(err('auth/popup-blocked'))).toContain('ha bloqueado la ventana de Google')
  })
  it('cerrar el popup no es un error', () => {
    expect(signInErrorMessage(err('auth/popup-closed-by-user'))).toBe('')
  })
  it('lo demás: mensaje genérico', () => {
    expect(signInErrorMessage(err('auth/otro'))).toBe('No se ha podido entrar con Google. Vuelve a intentarlo.')
  })
})
