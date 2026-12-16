import type { MatchSession } from '../../core/contracts'
import { startHostGuest, type Clock, type HGView, type HostGuestGame } from '../realtime/host-guest'
import { START_PAUSE_MS, TICK_HZ } from './config'
import { interpolateWorld } from './interp'
import { clampToHalf, initialWorld, step, type Side, type Vec, type World } from './physics'
import { inputWire, parseInput, parseScore, parseSnap, snapWire } from './protocol'

export type View = HGView<World>
export type { Clock }

const TICK_MS = 1000 / TICK_HZ
/** Duración mínima y máxima del suavizado entre dos entradas del invitado. */
const INPUT_SPAN_MIN_MS = TICK_MS
const INPUT_SPAN_MAX_MS = 100

/**
 * El air hockey sobre el bucle anfitrión/invitado. La entrada es el objetivo
 * del mazo propio ya recortado a su mitad, o null antes del primer puntero
 * (el mazo se queda donde está). R es el marcador.
 */
function airhockeyGame(session: MatchSession, toWorld: (px: Vec) => Vec): HostGuestGame<World, Vec | null, World['score']> {
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const home = initialWorld().mallets.guest
  const aim = (): Vec | null =>
    session.input.hasPointer?.() === false ? null : toWorld({ x: session.input.get('aimX'), y: session.input.get('aimY') })

  // Objetivo del invitado en el anfitrión: se recorre de `from` a `to` en `span` ms
  // desde `at`, para que su mazo no avance a saltos cuando las entradas llegan a 30 Hz.
  let guestMove: { from: Vec; to: Vec; at: number; span: number } | null = null
  const along = (move: NonNullable<typeof guestMove>, now: number): Vec => {
    const { from, to, at, span } = move
    const f = Math.min(1, Math.max(0, (now - at) / span))
    return { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }
  }

  return {
    key: 'ah',
    resumeKey: 'score',
    initialWorld,
    step(world, local, remote, dt) {
      const stay = (side: Side): Vec => ({ x: world.mallets[side].x, y: world.mallets[side].y })
      const r = step(world, { host: local ?? stay('host'), guest: remote ?? stay('guest') }, dt)
      return { world: r.world, goal: r.goal !== null }
    },
    over: (w) => w.over,
    tick: (w) => w.tick,
    score: (w) => w.score,
    readInput() {
      const a = aim()
      // El invitado siempre manda un objetivo: antes del primer puntero, su posición inicial.
      if (!a) return mySide === 'guest' ? { x: home.x, y: home.y } : null
      return clampToHalf(mySide, a)
    },
    hostReceive(incoming, now) {
      if (!incoming) return // parseInput nunca da null a una entrada válida
      const to = clampToHalf('guest', incoming)
      const span = guestMove ? Math.min(INPUT_SPAN_MAX_MS, Math.max(INPUT_SPAN_MIN_MS, now - guestMove.at)) : INPUT_SPAN_MIN_MS
      guestMove = { from: guestMove ? along(guestMove, now) : to, to, at: now, span }
    },
    // Sin entradas aún, el mazo del invitado se queda donde está.
    hostRemote: (now, world) => (guestMove ? along(guestMove, now) : { x: world.mallets.guest.x, y: world.mallets.guest.y }),
    inputWire: (i) => inputWire(i ?? home),
    parseInput,
    snapWire,
    parseSnap,
    interpolate: interpolateWorld,
    guestView(sampled, _latest, input) {
      // Predicción local: el mazo propio se dibuja donde apunta, sin esperar al anfitrión.
      const base = sampled ?? initialWorld()
      const target = input ?? home
      return {
        ...base,
        puck: { ...base.puck },
        mallets: { host: { ...base.mallets.host }, guest: { ...target, vx: 0, vy: 0 } },
        score: { ...base.score },
      }
    },
    saveState: (w) => ({ host: w.score.host, guest: w.score.guest }),
    parseState: parseScore,
    restoreState(w, score) {
      // El disco vuelve al centro con la pausa de salida.
      return { ...w, score: { ...score }, puck: initialWorld().puck, pauseMs: START_PAUSE_MS }
    },
  }
}

/**
 * Bucle del air hockey sin dibujo (ver `startHostGuest`). El invitado manda su
 * objetivo y dibuja su propio mazo donde apunta (predicción local).
 * `opts.world` fija el mundo inicial del anfitrión (tests).
 */
export function startAirHockey(
  session: MatchSession,
  toWorld: (px: Vec) => Vec,
  onFrame: (v: View) => void,
  clock?: Clock,
  opts?: { world?: World },
): { ready(): void; stop(): void } {
  return startHostGuest(session, airhockeyGame(session, toWorld), onFrame, clock, opts)
}
