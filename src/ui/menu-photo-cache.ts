import { watchMenuPhoto } from '../core/menu-photo'

type Listener = (dataUrl: string | null) => void

/**
 * Caché de la foto del menú a nivel de módulo: una única suscripción a
 * `watchMenuPhoto` compartida por todas las visitas al menú. No se cancela al
 * salir de la pantalla, así que la foto (hasta ~700 KB) no se vuelve a
 * descargar en cada visita.
 */
let source: (() => void) | null = null
let loaded = false
let current: string | null = null
const listeners = new Set<Listener>()

/**
 * Escucha la foto del menú. Si ya se conoce, avisa enseguida con el valor en
 * caché. Devuelve la función que deja de escuchar (la suscripción compartida
 * sigue viva).
 */
export function subscribeMenuPhoto(cb: Listener): () => void {
  listeners.add(cb)
  if (!source) {
    source = watchMenuPhoto((dataUrl) => {
      loaded = true
      current = dataUrl
      for (const l of [...listeners]) l(dataUrl)
    })
  } else if (loaded) {
    cb(current)
  }
  return () => {
    listeners.delete(cb)
  }
}

/** Cancela la suscripción compartida y olvida el valor (al cerrar sesión y en pruebas). */
export function resetMenuPhotoCache(): void {
  source?.()
  source = null
  loaded = false
  current = null
  listeners.clear()
}
