import { createSnapBuffer as createBuffer } from '../realtime/snap-buffer'
import type { Body, World } from './physics'

export { INTERP_DELAY_MS } from '../realtime/snap-buffer'

/** Una instantánea tiene la misma forma que el mundo del anfitrión. */
export type Snap = World

const lerp = (a: number, b: number, f: number) => a + (b - a) * f
const lerpBody = (a: Body, b: Body, f: number): Body => ({
  x: lerp(a.x, b.x, f),
  y: lerp(a.y, b.y, f),
  vx: lerp(a.vx, b.vx, f),
  vy: lerp(a.vy, b.vy, f),
})

/** Disco y mazos interpolados entre dos instantáneas; el resto, de la primera. */
export function interpolateWorld(a: World, b: World, f: number): World {
  return {
    ...a,
    puck: lerpBody(a.puck, b.puck, f),
    mallets: { host: lerpBody(a.mallets.host, b.mallets.host, f), guest: lerpBody(a.mallets.guest, b.mallets.guest, f) },
    score: { ...a.score },
  }
}

/** Buffer de instantáneas del air hockey (tras un gol el disco se recoloca de golpe: no se interpola). */
export function createSnapBuffer() {
  return createBuffer<World>(interpolateWorld, (w) => w.tick, (w) => w.score)
}
