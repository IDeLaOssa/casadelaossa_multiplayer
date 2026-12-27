/**
 * Entrenamiento de baloncesto: tiro libre por la pista, sin defensor, con la misma física que la
 * partida. El balón vuelve a las manos tras cada tiro y se lleva la racha (la mejor se guarda en
 * este navegador). Sin red, sin reloj y sin final.
 */
import type { InputSource } from '../../core/contracts'
import { defaultClock, startPracticeLoop, type Clock, type PracticeLoop } from '../court/practice'
import { RIM, TICK_HZ } from './config'
import type { BcView } from './controller'
import { createInputReader } from './input'
import { CARRY_DIST, initialWorld, step, type PlayerInput, type StepEvent, type World } from './physics'

export const BEST_KEY = 'bc-practice-best'
/** Cuánto tarda el balón en volver tras una canasta y tras un fallo (ms; el rebote se puede coger antes). */
const BACK_MADE_MS = 600
const BACK_MISS_MS = 900
const DT = 1 / TICK_HZ
const IDLE: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0 }
/** El jugador rival, fuera del mundo: ni se ve ni defiende. */
const AWAY = -5000

export type PracticeBcView = BcView & { practice: { streak: number; best: number } }

function loadBest(): number {
  try {
    const n = Number(localStorage.getItem(BEST_KEY))
    return Number.isSafeInteger(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}
function saveBest(n: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(n))
  } catch {
    /* sin almacenamiento */
  }
}

const alone = (w: World): World => ({
  ...w,
  clockMs: Infinity,
  players: { ...w.players, guest: { ...w.players.guest, x: AWAY, y: AWAY } },
})

function toHands(w: World): World {
  const p = w.players.host
  return {
    ...w,
    owner: 'host',
    lastTouch: 'host',
    mustClear: null,
    pauseMs: 0,
    noTouch: { host: 0, guest: 0 },
    ball: { x: p.x + p.fx * CARRY_DIST, y: p.y + p.fy * CARRY_DIST, z: 0, vx: 0, vy: 0, vz: 0 },
  }
}

export function startBasketballPractice(input: InputSource, onFrame: (v: PracticeBcView) => void, clock: Clock = defaultClock): PracticeLoop {
  const read = createInputReader(input)
  let world = alone({ ...initialWorld(), pauseMs: 0 })
  let streak = 0
  let best = loadBest()
  let lastBasket: BcView['lastBasket'] = null
  /** Lo que falta para que el balón vuelva (null: lo tengo o está en el aire). */
  let backMs: number | null = null
  /** Lo que ya estaba pulsado al empezar no cuenta. */
  const first = read()
  world.lastPresses = { ...world.lastPresses, host: { dribble: first.dribble, steal: first.steal } }
  world.shootHeld = { ...world.shootHeld, host: first.shoot }

  function stepOnce(i: PlayerInput): void {
    const prev = world
    const events: StepEvent[] = []
    let next = step(world, { host: i, guest: IDLE }, DT, { local: 'host', events })
    const basket = events.find((e) => e.type === 'basket')
    if (basket) {
      streak++
      if (streak > best) {
        best = streak
        saveBest(best)
      }
      lastBasket = { n: (lastBasket?.n ?? 0) + 1, by: 'host', points: basket.points }
      // La física saca el rival desde el centro: aquí me quedo donde estaba y el balón cae del aro.
      next = alone({
        ...next,
        players: { ...next.players, host: prev.players.host },
        score: { host: 0, guest: 0 },
        over: null,
        owner: null,
        lastTouch: 'host',
        pauseMs: 0,
        ball: { x: RIM.x, y: RIM.y, z: 0, vx: 0, vy: 0, vz: 0 },
      })
      backMs = BACK_MADE_MS
    } else if (prev.shot && !next.shot) {
      streak = 0
      backMs = BACK_MISS_MS
    }
    if (next.owner === 'host') backMs = null
    else if (backMs !== null) {
      backMs -= DT * 1000
      if (backMs <= 0) {
        next = toHands(next)
        backMs = null
      }
    }
    world = next
  }

  return startPracticeLoop(clock, {
    step(n) {
      const i = read()
      for (let k = 0; k < n; k++) stepOnce(i)
    },
    frame() {
      onFrame({ world, mySide: 'host', waiting: false, transport: 'p2p', rttMs: null, canBlock: false, lastBasket, practice: { streak, best } })
    },
  })
}
