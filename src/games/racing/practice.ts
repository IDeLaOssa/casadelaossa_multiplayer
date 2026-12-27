/**
 * Entrenamiento de carreras: vueltas sin límite y sin rival, con la misma física, la misma salida y
 * el mismo fantasma (y récord) del circuito que la partida. Sin red.
 */
import type { InputSource } from '../../core/contracts'
import { defaultClock, startPracticeLoop, type Clock, type PracticeLoop } from '../court/practice'
import { newCar, stepCar, type CarInput } from './car'
import { COUNTDOWN_MS, TICK_HZ } from './config'
import type { RcView } from './controller'
import { createGhostTracker, loadGhost } from './ghost'
import { createInputReader } from './input'
import { newProgress, updateProgress } from './race'
import { trackById, type CircuitId } from './tracks'

const DT = 1 / TICK_HZ
const TICK_MS = 1000 / TICK_HZ
/** Los golpes seguidos (rebotar contra el mismo muro) cuentan como un solo choque. */
const CRASH_COOLDOWN_MS = 300
const IDLE: CarInput = { throttle: 0, steer: 0, handbrake: false }

export type PracticeRcView = RcView & {
  /** Tiempo de la vuelta en curso (antes de cruzar la meta, desde la salida). */
  lapMs: number
  /** Récord guardado del circuito (el del fantasma), si lo hay. */
  recordMs: number | null
}

export function startRacingPractice(
  input: InputSource,
  circuit: CircuitId,
  onFrame: (v: PracticeRcView) => void,
  clock: Clock = defaultClock,
  opts: { autoThrottle?: () => boolean } = {},
): PracticeLoop {
  const track = trackById(circuit)
  const read = createInputReader(input, opts.autoThrottle)
  let car = newCar(track, 0)
  let prog = newProgress(track, car)
  const ghost = createGhostTracker(track, circuit)
  let recordMs = loadGhost(circuit)?.ms ?? null
  let newsSeen = 0
  let goAt: number | null = null
  let lapStartMs = 0
  /** Última vuelta por la que se ha cruzado la meta (-1: aún ninguna). */
  let lapSeen = -1
  let crashes = 0
  let lastCrashAt = -Infinity

  const raceMs = (now: number) => (goAt === null ? 0 : Math.max(0, now - goAt))
  const phase = (now: number): RcView['phase'] => (goAt === null ? 'waiting' : now < goAt ? 'countdown' : 'racing')

  function simulate(n: number, now: number): void {
    if (phase(now) !== 'racing') return ghost.discard()
    const i = n > 0 ? read() : IDLE
    for (let j = 0; j < n; j++) {
      car = stepCar(car, i, track, DT, prog.i)
      if (car.hit && now - lastCrashAt >= CRASH_COOLDOWN_MS) {
        lastCrashAt = now
        crashes++
      }
      const ms = Math.max(0, Math.round(now - goAt! - (n - 1 - j) * TICK_MS))
      prog = updateProgress(prog, track, car, ms, Infinity)
      ghost.step(prog, car, ms)
      if (prog.dist >= 0 && prog.lap > lapSeen) {
        lapSeen = prog.lap
        lapStartMs = ms
      }
    }
    const news = ghost.news()
    if (news && news.id !== newsSeen) {
      newsSeen = news.id
      // Si no se ha podido guardar, vale la mejor de esta sesión.
      recordMs = loadGhost(circuit)?.ms ?? Math.min(recordMs ?? news.ms, news.ms)
    }
  }

  return startPracticeLoop(clock, {
    onReady(now) {
      goAt = now + COUNTDOWN_MS
    },
    // Sin mirar no se conduce: la vuelta en curso no cuenta.
    onHide: () => ghost.discard(),
    step: simulate,
    frame(now) {
      const ph = phase(now)
      const ms = raceMs(now)
      onFrame({
        track,
        laps: Infinity,
        me: { car: { ...car }, progress: prog, name: '', side: 'host' },
        rivals: [],
        phase: ph,
        countdownMs: ph === 'countdown' ? goAt! - now : 0,
        raceMs: ms,
        lapMs: ms - lapStartMs,
        order: ['host'],
        gapMs: null,
        transport: 'p2p',
        rttMs: null,
        result: null,
        finishTimes: {},
        rivalSilent: false,
        ghost: ph === 'racing' ? ghost.pose(ms) : null,
        lapNews: ghost.news(),
        crashes,
        recordMs,
      })
    },
  })
}
