import type { MatchSession } from '../../core/contracts'
import { createSnapBuffer } from './snap-buffer'
import { storageGet, storageRemove, storageSet } from './storage'

export type Side = 'host' | 'guest'
export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }
export type Transport = 'p2p' | 'relay' | 'store'
export type HGView<W> = { world: W; mySide: Side; waiting: boolean; transport: Transport }

/** Lo que cada juego aporta al bucle. W = mundo, I = entrada del invitado, R = estado que sobrevive a una recarga del anfitrión. */
export interface HostGuestGame<W, I, R> {
  /** Prefijo de las claves de sessionStorage: `${key}-score:{matchId}` y `${key}-live:{matchId}`. */
  key: string
  /** Campo del mensaje 'resume' que lleva el estado: `{t:'resume', [resumeKey]: R}`. Por defecto 'state'. */
  resumeKey?: string
  initialWorld(): W
  /** Un paso fijo del anfitrión. `goal` true si en este paso hubo gol (se guarda `saveState`). */
  step(world: W, local: I, remote: I, dt: number): { world: W; goal: boolean }
  over(w: W): Side | null
  tick(w: W): number
  score(w: W): Record<Side, number>
  /** Entrada local del instante actual (anfitrión: la suya; invitado: la que manda). */
  readInput(now: number): I
  /** El anfitrión recibe una entrada del invitado (ya validada y en orden). Permite suavizar. */
  hostReceive(incoming: I, now: number): void
  /** Entrada del invitado que el anfitrión usa en `now`. */
  hostRemote(now: number, world: W): I
  // red
  /** Sin `t` ni `seq`. */
  inputWire(i: I): Record<string, unknown>
  parseInput(x: Record<string, unknown>): I | null
  /** Sin `t` ni `epoch`. */
  snapWire(w: W): Record<string, unknown>
  parseSnap(x: Record<string, unknown>): W | null
  /** El buffer no llama a `interpolate` a través de un gol (cambio de `score`). */
  interpolate(a: W, b: W, f: number): W
  /** Mundo que pinta el invitado a partir del interpolado (predicción local). */
  guestView(sampled: W | null, latest: W | null, input: I, dt: number): W
  // recarga del anfitrión
  saveState(w: W): R
  /** Valida rangos; null si no es posible. Se usa para lo guardado en sessionStorage y para el 'resume'. */
  parseState(x: unknown): R | null
  /** Aplica el estado recuperado a `fresh` (el mundo actual del anfitrión recién arrancado). */
  restoreState(fresh: W, r: R): W
}

const TICK_HZ = 60
const DT = 1 / TICK_HZ
const TICK_MS = 1000 / TICK_HZ
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5
const SILENCE_MS = 3000
const HELLO_MS = 1000
/** Ticks entre instantáneas (60 Hz / 3 = 20/s en p2p, 60 Hz / 4 = 15/s en el relé). */
const SNAP_EVERY = { p2p: 3, relay: 4, store: 4 } as const
/** Ticks entre entradas del invitado (30/s en p2p, 15/s en el relé). */
const INPUT_EVERY = { p2p: 2, relay: 4, store: 4 } as const
/** Instantáneas que manda el anfitrión al acabar, antes de parar. */
const FINAL_SNAPS = 5
/** Si el invitado no llega a dibujar el final en este tiempo desde que llegó, termina igualmente. */
const OVER_SHOW_MAX_MS = 1000
/** Diferencia de `seq` a partir de la cual una entrada «antigua» se toma por un reinicio del invitado. */
const SEQ_RESTART_GAP = 1_000_000
/** Un anfitrión recién arrancado adopta el estado del invitado ('resume') solo durante este tiempo desde ready(). */
const RESUME_WINDOW_MS = 15_000
const EPOCH_MAX = 32

type Obj = Record<string, unknown>
type Msg<W, I, R> =
  | { t: 'hi' }
  | { t: 'in'; seq: number; input: I }
  | { t: 'snap'; epoch: string; world: W }
  | { t: 'resume'; state: R }

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null
export const seqOk = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0
export const epochOk = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= EPOCH_MAX

const newEpoch = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36)

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle anfitrión/invitado sin dibujo. El anfitrión simula a TICK_HZ con pasos
 * fijos y manda instantáneas; el invitado manda su entrada, interpola las
 * instantáneas y pinta su mundo con `guestView` (predicción local).
 * `opts.world` fija el mundo inicial del anfitrión (tests).
 *
 * Arranque: ningún lado manda "hi" ni entradas hasta `ready()` (escena dibujada),
 * y el anfitrión está en espera hasta el primer mensaje del invitado.
 *
 * Recarga del anfitrión: cada arranque lleva su propio epoch. El estado
 * (`saveState`) se guarda en sessionStorage en cada gol; si se perdió pero la
 * partida estaba en curso (marca `live`), el anfitrión adopta el que le manda
 * el invitado ('resume') durante RESUME_WINDOW_MS desde `ready()`.
 */
export function startHostGuest<W, I, R>(
  session: MatchSession,
  game: HostGuestGame<W, I, R>,
  onFrame: (v: HGView<W>) => void,
  clock: Clock = defaultClock,
  opts?: { world?: W },
): { ready(): void; stop(): void } {
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const net = session.net
  const transport = (): Transport => net.transport?.() ?? 'p2p'
  const resumeKey = game.resumeKey ?? 'state'

  let stopped = false
  let finished = false
  /** La escena propia ya está dibujada: hasta entonces no se manda "hi" ni entradas. */
  let isReady = false
  let readyAt: number | null = null
  /** Último mensaje del rival; null mientras no ha llegado ninguno (el rival no está listo). */
  let lastHeard: number | null = null
  const cancels: (() => void)[] = []

  // Pestaña oculta: no se manda "hi" ni entradas (el rival ve la espera)
  // y el anfitrión pausa la simulación.
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  let hidden = pageHidden()
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      hidden = pageHidden()
      if (!hidden && isReady) send({ t: 'hi' })
    }
    document.addEventListener('visibilitychange', onVisibility)
    cancels.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }
  /** Se puede hablar con el rival: escena dibujada y pestaña visible. */
  const active = () => isReady && !hidden

  const waiting = () => lastHeard === null || clock.now() - lastHeard >= SILENCE_MS
  const finishOnce = (w: W) => {
    const over = game.over(w)
    if (finished || !over) return
    finished = true
    const s = game.score(w)
    session.finish({ winner: over === mySide ? 'me' : 'opponent', score: `${s.host}-${s.guest}` })
  }
  const send = (data: unknown) => {
    if (!stopped) net.send(data)
  }
  const frame = (world: W) => onFrame({ world, mySide, waiting: waiting(), transport: transport() })

  /** Valida el sobre (`t`, `seq`, `epoch`) y delega el contenido en el juego. */
  const parse = (x: unknown): Msg<W, I, R> | null => {
    if (!isObj(x)) return null
    switch (x.t) {
      case 'hi':
        return { t: 'hi' }
      case 'in': {
        if (!seqOk(x.seq)) return null
        const input = game.parseInput(x)
        return input === null ? null : { t: 'in', seq: x.seq, input }
      }
      case 'snap': {
        if (!epochOk(x.epoch)) return null
        const world = game.parseSnap(x)
        return world === null ? null : { t: 'snap', epoch: x.epoch, world }
      }
      case 'resume': {
        const state = game.parseState(x[resumeKey])
        return state === null ? null : { t: 'resume', state }
      }
      default:
        return null
    }
  }

  const role = mySide === 'host' ? hostRole() : guestRole()

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg = parse(data)
      if (!msg) return
      lastHeard = clock.now()
      role.onMessage(msg)
    }),
  )
  cancels.push(
    clock.every(HELLO_MS, () => {
      if (active()) send({ t: 'hi' })
      role.onHello()
    }),
  )

  function hostRole() {
    let world = opts?.world ? structuredClone(opts.world) : game.initialWorld()
    const epoch = newEpoch()
    // Estado propio guardado en cada gol (de confianza) y marca de partida en curso.
    // El 'resume' del invitado solo se acepta si hubo partida (marca) pero se perdió
    // el estado; en una partida nueva se ignora, para que no pueda inflarlo.
    const stateKey = `${game.key}-score:${session.matchId}`
    const liveKey = `${game.key}-live:${session.matchId}`
    const saved = loadState(stateKey)
    if (saved) world = game.restoreState(world, saved)
    const resumeAllowed = !saved && storageGet(liveKey) !== null
    storageSet(liveKey, '1')
    let scoredSinceStart = false
    let resumed = false
    let acc = 0
    let last = clock.now()
    let finalSnaps = 0
    /** Último `seq` de entrada aplicado: una entrada atrasada o repetida se descarta. */
    let lastSeq = -1

    function loadState(k: string): R | null {
      try {
        return game.parseState(JSON.parse(storageGet(k) ?? 'null'))
      } catch {
        return null
      }
    }

    const snap = () => send({ t: 'snap', epoch, ...game.snapWire(world) })

    /** Adopta el estado del invitado si este mundo es recién nacido (`state` ya validado). */
    const resume = (state: R) => {
      if (!resumeAllowed || resumed || scoredSinceStart || readyAt === null || clock.now() - readyAt >= RESUME_WINDOW_MS) return
      resumed = true
      world = game.restoreState(world, state)
      snap()
    }

    const cancelTick = clock.every(TICK_MS, () => {
      const now = clock.now()
      const elapsed = now - last
      last = now
      if (game.over(world)) {
        snap()
        if (++finalSnaps >= FINAL_SNAPS) cancelTick()
      } else if (!active() || waiting()) {
        // Pausa (hasta que los dos estén listos, con la pestaña oculta o mientras el rival calla): no se acumula el tiempo.
        acc = 0
      } else {
        acc += elapsed
        let n = Math.floor(acc / TICK_MS + 1e-6)
        if (n > MAX_STEPS_PER_TICK) {
          n = MAX_STEPS_PER_TICK
          acc = 0
        } else acc = Math.max(0, acc - n * TICK_MS)
        const local = game.readInput(now)
        const remote = game.hostRemote(now, world)
        const every = SNAP_EVERY[transport()]
        for (let i = 0; i < n && !game.over(world); i++) {
          const r = game.step(world, local, remote, DT)
          world = r.world
          if (r.goal) {
            scoredSinceStart = true
            storageSet(stateKey, JSON.stringify(game.saveState(world)))
          }
          if (game.over(world)) {
            storageRemove(stateKey)
            storageRemove(liveKey)
            snap()
            finalSnaps = 1
            finishOnce(world)
          } else if (game.tick(world) % every === 0) snap()
        }
      }
      frame(world)
    })
    cancels.push(cancelTick)

    return {
      // Tras el final, la última instantánea se reenvía con cada latido y como respuesta
      // a cualquier mensaje del invitado, por si se perdieron las anteriores.
      onHello: () => {
        if (game.over(world)) snap()
      },
      onMessage: (msg: Msg<W, I, R>) => {
        if (game.over(world)) {
          if (msg.t === 'in' || msg.t === 'hi') snap()
          return
        }
        if (msg.t === 'resume') return resume(msg.state)
        // Un seq mucho menor que el último es un invitado reiniciado (otro reloj), no uno atrasado.
        if (msg.t !== 'in' || (msg.seq <= lastSeq && lastSeq - msg.seq <= SEQ_RESTART_GAP)) return
        lastSeq = msg.seq
        game.hostReceive(msg.input, clock.now())
      },
    }
  }

  function guestRole() {
    const newBuffer = () => createSnapBuffer(game.interpolate, game.tick, game.score)
    let buffer = newBuffer()
    let latest: W | null = null
    let frames = 0
    /** Epoch del anfitrión en curso y los ya sustituidos (una instantánea tardía de uno viejo se ignora). */
    let epoch: string | null = null
    const oldEpochs = new Set<string>()
    const stateJson = (r: R) => JSON.stringify(r)
    /** Estado de un mundo recién empezado: no hace falta pedir que se conserve. */
    const freshState = stateJson(game.saveState(game.initialWorld()))
    /** Último estado visto, para pedir al anfitrión recargado que lo conserve. */
    let lastState: R | null = null
    /** 'resume' pendiente: se repite con cada latido hasta que el anfitrión lo refleje o pasen 15 s. */
    let resumeReq: { state: R; at: number } | null = null
    const sendResume = () => {
      if (!resumeReq) return
      if (clock.now() - resumeReq.at >= RESUME_WINDOW_MS) resumeReq = null
      else send({ t: 'resume', [resumeKey]: resumeReq.state })
    }
    // Empieza en la hora de pared: tras recargar, el invitado sigue por encima de lo
    // que ya vio el anfitrión (manda como mucho 30 entradas/s, menos que 1000 ms/s).
    let seq = Date.now()
    let overSnap: { snap: W; at: number } | null = null

    cancels.push(
      clock.every(TICK_MS, () => {
        const now = clock.now()
        const input = game.readInput(now)
        if (active() && ++frames % INPUT_EVERY[transport()] === 0) send({ t: 'in', seq: ++seq, ...game.inputWire(input) })
        const s = buffer.sample(now)
        // Se termina al dibujar el final (así se ve el último gol) o, como tope, al
        // segundo de haberlo recibido.
        if (s && game.over(s)) finishOnce(s)
        else if (overSnap && now - overSnap.at >= OVER_SHOW_MAX_MS) finishOnce(overSnap.snap)
        frame(game.guestView(s, latest, input, DT))
      }),
    )

    return {
      onHello: () => {
        if (active()) sendResume()
      },
      onMessage: (msg: Msg<W, I, R>) => {
        if (msg.t !== 'snap' || oldEpochs.has(msg.epoch)) return
        const snap = msg.world
        if (msg.epoch !== epoch) {
          if (epoch !== null) {
            // El anfitrión ha recargado: sus ticks vuelven a empezar.
            oldEpochs.add(epoch)
            buffer = newBuffer()
            latest = null
            overSnap = null
            if (lastState && stateJson(lastState) !== freshState) {
              resumeReq = { state: lastState, at: clock.now() }
              sendResume()
            }
          }
          epoch = msg.epoch
        }
        if (resumeReq) {
          const sc = game.score(snap)
          // Adoptado, o el mundo nuevo ya tiene goles propios (no lo adoptará).
          if (stateJson(game.saveState(snap)) === stateJson(resumeReq.state) || sc.host + sc.guest > 0) resumeReq = null
        }
        if (!resumeReq) lastState = game.saveState(snap)
        buffer.push(snap, clock.now())
        if (latest === null || game.tick(snap) > game.tick(latest)) latest = snap
        if (game.over(snap) && !overSnap) overSnap = { snap, at: clock.now() }
      },
    }
  }

  return {
    ready() {
      if (isReady || stopped) return
      isReady = true
      readyAt = clock.now()
      if (!hidden) send({ t: 'hi' })
    },
    stop() {
      if (stopped) return
      stopped = true
      for (const c of cancels.splice(0)) c()
    },
  }
}
