import type { MatchSession } from '../../core/contracts'
import { START_PAUSE_MS, TICK_HZ, winGoals } from './config'
import { createSnapBuffer } from './interp'
import { clampToHalf, initialWorld, step, type Side, type Vec, type World } from './physics'
import { parseMsg, snapWire, type AhMsg } from './protocol'

export type View = { world: World; mySide: Side; waiting: boolean; transport: 'p2p' | 'relay' | 'store' }

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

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
/** Si el invitado no llega a dibujar el `over` en este tiempo desde que llegó, termina igualmente. */
const OVER_SHOW_MAX_MS = 1000
/** Duración mínima y máxima del suavizado entre dos entradas del invitado. */
const INPUT_SPAN_MIN_MS = TICK_MS
const INPUT_SPAN_MAX_MS = 100
/** Diferencia de `seq` a partir de la cual una entrada «antigua» se toma por un reinicio del invitado. */
const SEQ_RESTART_GAP = 1_000_000
/** Un anfitrión recién arrancado adopta el marcador del invitado ('resume') solo durante este tiempo desde ready(). */
const RESUME_WINDOW_MS = 15_000

// sessionStorage puede no existir o fallar (modo privado): entonces se sigue sin él.
function storageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k)
  } catch {
    return null
  }
}
function storageSet(k: string, v: string): void {
  try {
    sessionStorage.setItem(k, v)
  } catch {
    /* sin almacenamiento */
  }
}
function storageRemove(k: string): void {
  try {
    sessionStorage.removeItem(k)
  } catch {
    /* sin almacenamiento */
  }
}
function loadScore(k: string): World['score'] | null {
  try {
    const v = JSON.parse(storageGet(k) ?? 'null') as unknown
    const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < winGoals()
    const o = v as World['score'] | null
    return o && typeof o === 'object' && ok(o.host) && ok(o.guest) ? { host: o.host, guest: o.guest } : null
  } catch {
    return null
  }
}

const newEpoch = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36)

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle del air hockey sin dibujo. El anfitrión simula a TICK_HZ con pasos
 * fijos y manda instantáneas; el invitado manda su objetivo, interpola las
 * instantáneas y dibuja su propio mazo donde apunta (predicción local).
 * `opts.world` fija el mundo inicial del anfitrión (tests).
 *
 * Arranque: ningún lado manda "hi" ni entradas hasta `ready()` (mesa dibujada),
 * y el anfitrión está en espera hasta el primer mensaje del invitado. Así la
 * pausa de salida (START_PAUSE_MS) cuenta desde que los dos están listos.
 */
export function startAirHockey(
  session: MatchSession,
  toWorld: (px: Vec) => Vec,
  onFrame: (v: View) => void,
  clock: Clock = defaultClock,
  opts?: { world?: World },
): { ready(): void; stop(): void } {
  const mySide: Side = session.isHost ? 'host' : 'guest'
  const net = session.net
  const transport = (): View['transport'] => net.transport?.() ?? 'p2p'
  /** Objetivo del puntero en el mundo; null antes del primer movimiento (el mazo se queda donde está). */
  const aim = (): Vec | null =>
    session.input.hasPointer?.() === false ? null : toWorld({ x: session.input.get('aimX'), y: session.input.get('aimY') })

  let stopped = false
  let finished = false
  /** La mesa propia ya está dibujada: hasta entonces no se manda "hi" ni entradas. */
  let isReady = false
  let readyAt: number | null = null
  /** Último mensaje del rival; null mientras no ha llegado ninguno (el rival no está listo). */
  let lastHeard: number | null = null
  const cancels: (() => void)[] = []

  // Pestaña oculta: no se manda "hi" ni entradas (el rival ve «Esperando al rival…»)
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
  /** Se puede hablar con el rival: mesa dibujada y pestaña visible. */
  const active = () => isReady && !hidden

  const waiting = () => lastHeard === null || clock.now() - lastHeard >= SILENCE_MS
  const finishOnce = (w: Pick<World, 'over' | 'score'>) => {
    if (finished || !w.over) return
    finished = true
    session.finish({ winner: w.over === mySide ? 'me' : 'opponent', score: `${w.score.host}-${w.score.guest}` })
  }
  const send = (data: unknown) => {
    if (!stopped) net.send(data)
  }

  const role = mySide === 'host' ? hostRole() : guestRole()

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg = parseMsg(data)
      if (!msg) return
      lastHeard = clock.now()
      role.onMessage(msg)
    }),
  )
  cancels.push(
    clock.every(HELLO_MS, () => {
      if (active()) send({ t: 'hi' })
      role.onHello?.()
    }),
  )

  function hostRole() {
    let world = opts?.world ? structuredClone(opts.world) : initialWorld()
    // Recarga a mitad de partida: este arranque lleva su propio epoch. El invitado
    // lo nota, vacía su buffer y manda el marcador que veía ('resume').
    const epoch = newEpoch()
    // Marcador propio guardado en cada gol (de confianza) y marca de partida en curso.
    // El 'resume' del invitado solo se acepta si hubo partida (marca) pero se perdió
    // el marcador; en una partida nueva se ignora, para que no pueda inflarlo.
    const scoreKey = `ah-score:${session.matchId}`
    const liveKey = `ah-live:${session.matchId}`
    const saved = loadScore(scoreKey)
    if (saved) world = { ...world, score: saved }
    const resumeAllowed = !saved && storageGet(liveKey) !== null
    storageSet(liveKey, '1')
    let scoredSinceStart = false
    let resumed = false
    let acc = 0
    let last = clock.now()
    let finalSnaps = 0
    // Objetivo del invitado: se recorre de `from` a `to` en `span` ms desde `at`,
    // para que su mazo no avance a saltos cuando las entradas llegan a 30 Hz.
    let guestMove: { from: Vec; to: Vec; at: number; span: number } | null = null
    /** Último `seq` de entrada aplicado: una entrada atrasada o repetida se descarta. */
    let lastSeq = -1

    const guestTarget = (now: number): Vec => {
      if (!guestMove) return { x: world.mallets.guest.x, y: world.mallets.guest.y }
      const { from, to, at, span } = guestMove
      const f = Math.min(1, Math.max(0, (now - at) / span))
      return { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }
    }

    const snap = () => send(snapWire(world, epoch))

    /** Adopta el marcador del invitado si este mundo es recién nacido y el marcador es posible. */
    const resume = (score: World['score']) => {
      if (!resumeAllowed || resumed || scoredSinceStart || readyAt === null || clock.now() - readyAt >= RESUME_WINDOW_MS) return
      const max = winGoals() - 1
      const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= max
      if (!ok(score.host) || !ok(score.guest)) return
      resumed = true
      const fresh = initialWorld()
      world = { ...world, score: { host: score.host, guest: score.guest }, puck: fresh.puck, pauseMs: START_PAUSE_MS }
      snap()
    }

    const cancelTick = clock.every(TICK_MS, () => {
      const now = clock.now()
      const elapsed = now - last
      last = now
      if (world.over) {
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
        const hostAim = aim()
        const targets = {
          host: hostAim ? clampToHalf('host', hostAim) : { x: world.mallets.host.x, y: world.mallets.host.y },
          guest: guestTarget(now),
        }
        const every = SNAP_EVERY[transport()]
        for (let i = 0; i < n && !world.over; i++) {
          const r = step(world, targets, DT)
          world = r.world
          if (r.goal) {
            scoredSinceStart = true
            storageSet(scoreKey, JSON.stringify(world.score))
          }
          if (world.over) {
            storageRemove(scoreKey)
            storageRemove(liveKey)
            snap()
            finalSnaps = 1
            finishOnce(world)
          } else if (world.tick % every === 0) snap()
        }
      }
      onFrame({ world, mySide, waiting: waiting(), transport: transport() })
    })
    cancels.push(cancelTick)

    return {
      // Tras el final, la última instantánea se reenvía con cada latido y como respuesta
      // a cualquier mensaje del invitado, por si se perdieron las anteriores.
      onHello: () => {
        if (world.over) snap()
      },
      onMessage: (msg: AhMsg) => {
        if (world.over) {
          if (msg.t === 'in' || msg.t === 'hi') snap()
          return
        }
        if (msg.t === 'resume') return resume(msg.score)
        // Un seq mucho menor que el último es un invitado reiniciado (otro reloj), no uno atrasado.
        if (msg.t !== 'in' || (msg.seq <= lastSeq && lastSeq - msg.seq <= SEQ_RESTART_GAP)) return
        lastSeq = msg.seq
        const now = clock.now()
        const to = clampToHalf('guest', msg)
        const span = guestMove
          ? Math.min(INPUT_SPAN_MAX_MS, Math.max(INPUT_SPAN_MIN_MS, now - guestMove.at))
          : INPUT_SPAN_MIN_MS
        guestMove = { from: guestMove ? guestTarget(now) : to, to, at: now, span }
      },
    }
  }

  function guestRole() {
    const home = initialWorld().mallets.guest
    let buffer = createSnapBuffer()
    let frames = 0
    /** Epoch del anfitrión en curso y los ya sustituidos (una instantánea tardía de uno viejo se ignora). */
    let epoch: string | null = null
    const oldEpochs = new Set<string>()
    /** Último marcador visto, para pedir al anfitrión recargado que lo conserve. */
    let lastScore: World['score'] | null = null
    /** 'resume' pendiente: se repite con cada latido hasta que el anfitrión lo refleje o pasen 15 s. */
    let resumeReq: { score: World['score']; at: number } | null = null
    const sendResume = () => {
      if (!resumeReq) return
      if (clock.now() - resumeReq.at >= RESUME_WINDOW_MS) resumeReq = null
      else send({ t: 'resume', score: resumeReq.score })
    }
    // Empieza en la hora de pared: tras recargar, el invitado sigue por encima de lo
    // que ya vio el anfitrión (manda unas 30 entradas/s, menos que 1000 ms/s).
    let seq = Date.now()
    let overSnap: { snap: World; at: number } | null = null

    cancels.push(
      clock.every(TICK_MS, () => {
        const guestAim = aim()
        const target = guestAim ? clampToHalf('guest', guestAim) : { x: home.x, y: home.y }
        if (active() && ++frames % INPUT_EVERY[transport()] === 0) send({ t: 'in', x: target.x, y: target.y, seq: ++seq })
        const now = clock.now()
        const s = buffer.sample(now)
        // Se termina al dibujar el final (así se ve el último gol) o, como tope, al
        // segundo de haberlo recibido.
        if (s?.over) finishOnce(s)
        else if (overSnap && now - overSnap.at >= OVER_SHOW_MAX_MS) finishOnce(overSnap.snap)
        const base = s ?? initialWorld()
        const world: World = {
          ...base,
          puck: { ...base.puck },
          mallets: { host: { ...base.mallets.host }, guest: { ...target, vx: 0, vy: 0 } },
          score: { ...base.score },
        }
        onFrame({ world, mySide, waiting: waiting(), transport: transport() })
      }),
    )

    return {
      onHello: () => {
        if (active()) sendResume()
      },
      onMessage: (msg: AhMsg) => {
        if (msg.t !== 'snap' || oldEpochs.has(msg.epoch)) return
        const { t: _t, epoch: snapEpoch, ...snap } = msg
        if (snapEpoch !== epoch) {
          if (epoch !== null) {
            // El anfitrión ha recargado: sus ticks vuelven a empezar.
            oldEpochs.add(epoch)
            buffer = createSnapBuffer()
            overSnap = null
            if (lastScore && lastScore.host + lastScore.guest > 0) {
              resumeReq = { score: lastScore, at: clock.now() }
              sendResume()
            }
          }
          epoch = snapEpoch
        }
        if (resumeReq) {
          const { score } = resumeReq
          // Adoptado, o el mundo nuevo ya tiene goles propios (no lo adoptará).
          if ((snap.score.host === score.host && snap.score.guest === score.guest) || snap.score.host + snap.score.guest > 0) resumeReq = null
        }
        if (!resumeReq) lastScore = { ...snap.score }
        buffer.push(snap, clock.now())
        if (snap.over && !overSnap) overSnap = { snap, at: clock.now() }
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
