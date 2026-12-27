/**
 * Lo común del entrenamiento: el bucle a paso fijo (sin red) y la sesión que necesita el montaje
 * de cada juego, con un canal que no lleva a ninguna parte.
 */
import type { MatchSession, PracticeSession } from '../../core/contracts'

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

export const PRACTICE_HZ = 60
const TICK_MS = 1000 / PRACTICE_HZ
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5

export const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

export type PracticeLoop = { ready(): void; stop(): void }

/**
 * `step(n, now)` avanza `n` pasos fijos; solo tras `ready()` (campo dibujado) y con la pestaña a la
 * vista. `frame(now)` se llama en cada tick, se avance o no. `onHide`: se deja de mirar.
 */
export function startPracticeLoop(
  clock: Clock,
  p: { step(n: number, now: number): void; frame(now: number): void; onReady?(now: number): void; onHide?(): void },
): PracticeLoop {
  let isReady = false
  let stopped = false
  let acc = 0
  let last = clock.now()
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  let hidden = pageHidden()
  const onVisibility = () => {
    hidden = pageHidden()
    if (hidden) p.onHide?.()
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  const cancel = clock.every(TICK_MS, () => {
    const now = clock.now()
    const elapsed = now - last
    last = now
    if (!isReady || hidden) acc = 0
    else {
      acc += elapsed
      let n = Math.floor(acc / TICK_MS + 1e-6)
      if (n > MAX_STEPS_PER_TICK) {
        n = MAX_STEPS_PER_TICK
        acc = 0
      } else acc = Math.max(0, acc - n * TICK_MS)
      p.step(n, now)
    }
    p.frame(now)
  })
  return {
    ready() {
      if (isReady || stopped) return
      isReady = true
      p.onReady?.(clock.now())
    },
    stop() {
      if (stopped) return
      stopped = true
      cancel()
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}

/** La sesión con la que se monta el campo en el entrenamiento: sin rival y sin nada que mandar. */
export function practiceMatchSession(game: string, s: PracticeSession, rival: string): MatchSession {
  return {
    matchId: `practice-${game}`,
    me: s.me,
    opponent: { uid: '', name: rival, avatar: null, elo: 0 },
    isHost: true,
    options: s.options,
    input: s.input,
    net: { send() {}, onMessage: () => () => {}, history: async () => [], close() {} },
    finish() {},
  }
}
