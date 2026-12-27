/**
 * Cuándo apunta el ratón. Puro. A pantalla completa el puntero siempre está sobre el campo, y un
 * ratón quieto (Chrome manda `pointermove` sintéticos al cambiar la maquetación) desviaría los
 * chutes de quien juega con teclado: el ratón solo apunta si se ha movido de verdad o se ha hecho
 * clic, y deja de hacerlo al rato de quedarse quieto, salvo que cargue el chute con su botón.
 */
import type { Vec } from './types'

/** Recorrido (px) a partir del cual cuenta como movido. */
export const AIM_MOVE_PX = 6
export const AIM_IDLE_MS = 1500
/** Tras soltar, la dirección conservada aguanta lo justo para que el chute la vea (ms). */
const RELEASE_MS = 250

export function createMouseAim() {
  /** Última posición vista: `at` para saber si se mueve, `local` (en el lienzo) para apuntar. */
  let at: Vec | null = null
  let local: Vec = { x: 0, y: 0 }
  let active = false
  let movedAt = 0
  let travel = 0
  let pressed = false
  /** Se ha movido desde la última lectura. */
  let moved = false
  let wasCharging = false
  /** Dirección (del jugador al punto, en el mundo) con la que va la carga, y cuándo se soltó. */
  let held: Vec | null = null
  let releasedAt = 0

  function expire(now: number) {
    if (active && !pressed && now - movedAt > AIM_IDLE_MS) {
      active = false
      travel = 0
    }
  }

  function touch(now: number) {
    active = true
    moved = true
    movedAt = now
    travel = 0
  }

  return {
    move(client: Vec, on: Vec, now: number): void {
      expire(now)
      const d = at ? Math.hypot(client.x - at.x, client.y - at.y) : 0
      at = { x: client.x, y: client.y }
      local = { x: on.x, y: on.y }
      if (d <= 0) return
      travel += d
      if (active || travel >= AIM_MOVE_PX) touch(now)
    },
    /** Clic: apunta en el acto. `charges`: es el botón que carga el chute. */
    press(client: Vec, on: Vec, now: number, charges: boolean): void {
      at = { x: client.x, y: client.y }
      local = { x: on.x, y: on.y }
      pressed ||= charges
      touch(now)
    },
    release(now: number): void {
      if (!pressed) return
      pressed = false
      movedAt = now
    },
    /** El ratón sale del campo: se olvida todo. */
    leave(): void {
      at = null
      active = pressed = moved = wasCharging = false
      travel = 0
      held = null
    },
    /**
     * Punto del mundo al que apuntar, o null. Cargando (`charging`), si el ratón caduca se sigue
     * apuntando en la dirección que tenía al empezar la carga (o la última que dio al moverse).
     */
    aim(now: number, charging: boolean, player: Vec | null, toWorld: (local: Vec) => Vec | null): Vec | null {
      expire(now)
      const live = active ? toWorld(local) : null
      if (charging) {
        if (!wasCharging) held = null
        if (live && player && (!wasCharging || moved)) held = { x: live.x - player.x, y: live.y - player.y }
      } else if (wasCharging) releasedAt = now
      wasCharging = charging
      moved = false
      if (live) return live
      if (!charging && now - releasedAt > RELEASE_MS) held = null
      return held && player ? { x: player.x + held.x, y: player.y + held.y } : null
    },
  }
}
