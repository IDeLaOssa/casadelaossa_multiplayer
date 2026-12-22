// El campeón vigente (quien ganó el último torneo terminado) y su 🏆.
//
// Hay una sola escucha de Firestore para toda la web: la abre app.ts al entrar
// (startChampion) y las pantallas solo se apuntan a este almacén (watchChampion).

import { watchLatestChampion } from '../core/tournaments'

type Listener = (uid: string | null) => void

let champion: string | null = null
let source: (() => void) | null = null
const listeners = new Set<Listener>()

/** Abre la escucha compartida (si ya está abierta, no hace nada). */
export function startChampion(): void {
  source ??= watchLatestChampion((uid) => {
    if (uid === champion) return
    champion = uid
    for (const l of [...listeners]) l(uid)
  })
}

/** Avisa enseguida con el campeón conocido y en cada cambio. Devuelve la función que deja de escuchar. */
export function watchChampion(cb: Listener): () => void {
  listeners.add(cb)
  cb(champion)
  return () => {
    listeners.delete(cb)
  }
}

export function currentChampion(): string | null {
  return champion
}

/** Corta la escucha y olvida el campeón (al cerrar sesión y en pruebas). */
export function resetChampion(): void {
  source?.()
  source = null
  champion = null
  listeners.clear()
}

/** El nombre, con 🏆 detrás si es el campeón vigente. */
export function withTrophy(name: string, uid: string, champion: string | null): string {
  return champion === uid ? `${name} 🏆` : name
}
