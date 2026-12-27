/**
 * Entrenamiento de air hockey: la misma mesa contra un mazo automático sencillo, que sigue el disco
 * con la velocidad limitada. Sin red y sin final.
 */
import type { InputSource } from '../../core/contracts'
import { defaultClock, startPracticeLoop, type Clock, type PracticeLoop } from '../court/practice'
import { CONTACT_GAP, MALLET_R, PUCK_R, START_PAUSE_MS, TABLE_H, TABLE_W, TICK_HZ } from './config'
import type { View } from './controller'
import { SUM_R, clampToHalf, initialWorld, step, type Vec, type World } from './physics'

/** Velocidad máxima del mazo automático (u/s). */
export const BOT_SPEED = 520
/** Pegado al disco tanto tiempo, el mazo automático se retira un momento (ms). */
const CONTACT_MAX_MS = 200
const RETREAT_MS = 500
/** El disco tanto tiempo en su campo sin salir: se aparta (y al doble, saco nuevo para mí). */
const STUCK_MS = 4000
const DT = 1 / TICK_HZ
const MID = TABLE_H / 2
const HOME_Y = 0.14 * TABLE_H
/** Holgura al rodear el disco. */
const AROUND = SUM_R + 14

type Bot = { contactMs: number; retreatMs: number; halfMs: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Adónde quiere ir el mazo de arriba. */
function botAim(w: World, bot: Bot): Vec {
  const p = w.puck
  const m = w.mallets.guest
  const home = { x: clamp(p.x, TABLE_W * 0.3, TABLE_W * 0.7), y: HOME_Y }
  if (p.y > MID || bot.retreatMs > 0) return home
  // Entre el disco y mi portería: empuja hacia la portería de enfrente.
  if (m.y < p.y - SUM_R * 0.5) {
    const dx = TABLE_W / 2 - p.x
    const dy = TABLE_H - p.y
    const d = Math.hypot(dx, dy) || 1
    const behind = { x: p.x - (dx / d) * SUM_R, y: p.y - (dy / d) * SUM_R }
    const lined = Math.hypot(m.x - behind.x, m.y - behind.y) < 24
    return lined ? { x: p.x + (dx / d) * 30, y: p.y + (dy / d) * 30 } : behind
  }
  // El disco está entre el mazo y su portería: se rodea por un lado, sin empujarlo hacia atrás.
  let side = m.x <= p.x ? -1 : 1
  if (p.x + side * AROUND < MALLET_R || p.x + side * AROUND > TABLE_W - MALLET_R) side = -side
  const beside = p.x + side * AROUND
  const clear = (m.x - p.x) * side >= SUM_R + 4
  if (!clear) return { x: beside, y: m.y }
  // Pegado al fondo no hay sitio detrás: se golpea de lado.
  if (p.y - AROUND < MALLET_R) return Math.abs(m.y - p.y) < 8 ? { x: p.x, y: p.y } : { x: m.x, y: p.y }
  return { x: m.x, y: p.y - AROUND }
}

/** El objetivo de este paso: hacia `botAim`, sin pasar de `BOT_SPEED`. */
function botTarget(w: World, bot: Bot): Vec {
  const m = w.mallets.guest
  const to = clampToHalf('guest', botAim(w, bot))
  const dx = to.x - m.x
  const dy = to.y - m.y
  const d = Math.hypot(dx, dy)
  const max = BOT_SPEED * DT
  return d <= max ? to : { x: m.x + (dx / d) * max, y: m.y + (dy / d) * max }
}

/** Saque desde mi campo. */
const serve = (w: World): World => ({ ...w, puck: { x: TABLE_W / 2, y: 0.62 * TABLE_H, vx: 0, vy: 0 }, rally: 0, pauseMs: START_PAUSE_MS })

export function startAirHockeyPractice(
  input: InputSource,
  /** Del puntero (px) al mundo; null: el puntero que hay ya no vale. */
  toWorld: (px: Vec) => Vec | null,
  onFrame: (v: View) => void,
  clock: Clock = defaultClock,
  opts: { world?: World } = {},
): PracticeLoop {
  let world: World = opts.world ? structuredClone(opts.world) : serve(initialWorld())
  const bot: Bot = { contactMs: 0, retreatMs: 0, halfMs: 0 }
  const mine = (): Vec => {
    const a = input.hasPointer?.() === false ? null : toWorld({ x: input.get('aimX'), y: input.get('aimY') })
    return a ? clampToHalf('host', a) : { x: world.mallets.host.x, y: world.mallets.host.y }
  }

  function stepOnce(host: Vec): void {
    const r = step(world, { host, guest: botTarget(world, bot) }, DT)
    // No hay final: el marcador sigue contando.
    world = { ...r.world, over: null }
    const { puck, mallets } = world
    const touching = Math.hypot(puck.x - mallets.guest.x, puck.y - mallets.guest.y) < SUM_R + CONTACT_GAP
    bot.retreatMs = Math.max(0, bot.retreatMs - DT * 1000)
    bot.contactMs = touching ? bot.contactMs + DT * 1000 : 0
    bot.halfMs = !r.goal && puck.y < MID + PUCK_R && world.pauseMs <= 0 ? bot.halfMs + DT * 1000 : 0
    if (bot.contactMs >= CONTACT_MAX_MS || Math.abs(bot.halfMs - STUCK_MS) < DT * 500) {
      bot.retreatMs = RETREAT_MS
      bot.contactMs = 0
    }
    if (bot.halfMs >= 2 * STUCK_MS) {
      world = serve(world)
      bot.halfMs = 0
    }
  }

  return startPracticeLoop(clock, {
    step(n) {
      const host = mine()
      for (let k = 0; k < n; k++) stepOnce(host)
    },
    frame() {
      onFrame({ world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: null })
    },
  })
}
