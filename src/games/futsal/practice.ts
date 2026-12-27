/**
 * Entrenamiento de fútbol sala: la misma física que la partida, solo contra el portero rival. El
 * balón vuelve a los pies al rato de marcar o perderlo. Sin red, sin reloj y sin final.
 */
import type { InputSource } from '../../core/contracts'
import { defaultClock, startPracticeLoop, type Clock, type PracticeLoop } from '../court/practice'
import type { CourtViewport } from '../court/view'
import { PRACTICE_HEADROOM_PX, TICK_HZ } from './config'
import type { FsView } from './controller'
import { createInputReader } from './input'
import { KEEPER_LEVELS, keeperTarget, stepKeeper } from './keeper'
import { CARRY_DIST, initialWorld, step, type KeeperLevel, type PlayerInput, type Vec, type World } from './physics'

/** Sin ser mío tanto tiempo, el balón vuelve a los pies (ms). */
export const RETURN_MS = 1500
const DT = 1 / TICK_HZ
const IDLE: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }
/** El jugador rival, fuera del mundo: ni se ve ni toca nada. */
const AWAY = -5000

const alone = (w: World): World => ({
  ...w,
  clockMs: Infinity,
  players: { ...w.players, guest: { ...w.players.guest, x: AWAY, y: AWAY } },
})

function toFeet(w: World): World {
  const p = w.players.host
  return {
    ...w,
    owner: 'host',
    pauseMs: 0,
    noTouch: { host: 0, guest: 0 },
    ballHist: [],
    ball: { x: p.x + p.fx * CARRY_DIST, y: p.y + p.fy * CARRY_DIST, vx: 0, vy: 0 },
  }
}

/**
 * Entrenando el balón vuelve a los pies allí donde estés, también pegado a la banda de arriba: en
 * vertical la cámara deja más sitio bajo el marcador.
 */
export function withHeadroom(viewport: CourtViewport): CourtViewport {
  return (view) => {
    const v = viewport(view)
    return view.h > view.w ? { ...v, insets: { ...v.insets, top: v.insets.top + PRACTICE_HEADROOM_PX } } : v
  }
}

export function startFutsalPractice(
  input: InputSource,
  onFrame: (v: FsView) => void,
  clock: Clock = defaultClock,
  opts: { touchAim?: () => Vec | null; keeper?: KeeperLevel; world?: World } = {},
): PracticeLoop {
  const read = createInputReader(input, 'host', opts.touchAim)
  const level = opts.keeper ?? 'normal'
  let world = alone(opts.world ? structuredClone(opts.world) : toFeet(initialWorld(level)))
  let lostMs = 0
  let lastGoal: FsView['lastGoal'] = null
  let aim: Vec | null = null
  let aimDir: Vec | null = null
  /** Lo que ya estaba pulsado al empezar no cuenta. */
  const first = read()
  world.lastPresses = { ...world.lastPresses, host: { dribble: first.dribble, steal: first.steal } }

  function stepOnce(i: PlayerInput): void {
    const r = step(world, { host: i, guest: IDLE }, DT, { local: 'host' })
    let next = r.world
    // Con `local`, el portero rival no se mueve solo (en la partida llega por la red).
    if (next.pauseMs <= 0) {
      const speed = KEEPER_LEVELS[level].speed
      next = { ...next, keepers: { ...next.keepers, guest: stepKeeper(next.keepers.guest, keeperTarget(next, 'guest', level), speed, DT) } }
    }
    if (r.goal) {
      lastGoal = { n: (lastGoal?.n ?? 0) + 1, by: r.goal }
      lostMs = 0
      world = alone(next)
      return
    }
    lostMs = next.owner === 'host' ? 0 : lostMs + DT * 1000
    world = next
    if (lostMs >= RETURN_MS) {
      world = toFeet(world)
      lostMs = 0
    }
  }

  return startPracticeLoop(clock, {
    step(n) {
      const i = read()
      aim = i.aim
      aimDir = i.aimDir ?? null
      for (let k = 0; k < n; k++) stepOnce(i)
    },
    frame() {
      onFrame({ world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: null, lastGoal, aim, aimDir })
    },
  })
}
