/**
 * ¿Enseñar «Instálala: Compartir → Añadir a pantalla de inicio»? Solo en Safari
 * de iPhone/iPad (los demás navegadores de iOS y las webviews no pueden
 * instalar), si no está ya instalada y el usuario no lo ha cerrado.
 */
export function shouldShowInstallHint(env: { ua: string; standalone: boolean; dismissed: boolean }): boolean {
  if (env.standalone || env.dismissed) return false
  const { ua } = env
  if (!/iPhone|iPad|iPod/.test(ua)) return false
  if (/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)) return false
  return /Safari\//.test(ua)
}

export const INSTALL_HINT_KEY = 'install-hint-dismissed'

/** Lee el entorno real; un almacenamiento bloqueado cuenta como «no cerrado». */
export function installHintWanted(): boolean {
  let dismissed = false
  try {
    dismissed = localStorage.getItem(INSTALL_HINT_KEY) !== null
  } catch {
    // sin almacenamiento
  }
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true
  return shouldShowInstallHint({ ua: navigator.userAgent, standalone, dismissed })
}

export function dismissInstallHint(): void {
  try {
    localStorage.setItem(INSTALL_HINT_KEY, '1')
  } catch {
    // sin almacenamiento: reaparecerá, no es grave
  }
}
