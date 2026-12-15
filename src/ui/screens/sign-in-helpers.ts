/** Piezas compartidas por las pantallas que llaman a signInWithGoogle. */

const SVG_NS = 'http://www.w3.org/2000/svg'

export function googleIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 48 48')
  svg.setAttribute('width', '20')
  svg.setAttribute('height', '20')
  svg.setAttribute('aria-hidden', 'true')
  const paths: Array<[string, string]> = [
    ['#ffc107', 'M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z'],
    ['#ff3d00', 'M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z'],
    ['#4caf50', 'M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z'],
    ['#1976d2', 'M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z'],
  ]
  for (const [fill, d] of paths) {
    const p = document.createElementNS(SVG_NS, 'path')
    p.setAttribute('fill', fill)
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

/** Texto para el usuario cuando falla el popup de Google; '' si lo cerró él. */
export function signInErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code ?? ''
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return ''
  if (code === 'auth/unauthorized-domain')
    return 'Esta web no está autorizada para entrar con Google. El administrador debe añadir este dominio en Firebase (Authentication → Configuración → Dominios autorizados).'
  if (code === 'auth/popup-blocked') return 'El navegador ha bloqueado la ventana de Google. Permite las ventanas emergentes para esta web y vuelve a intentarlo.'
  if (code === 'auth/network-request-failed') return 'No hay conexión. Comprueba tu red y vuelve a intentarlo.'
  return 'No se ha podido entrar con Google. Vuelve a intentarlo.'
}
