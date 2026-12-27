import type { MatchSession } from '../../core/contracts'
import { bumpCar, inDraft, newCar, stepCar, type Car, type CarInput } from './car'
import { COUNTDOWN_MS, SILENCE_MS, TICK_HZ, TRACE_STEP, raceLaps } from './config'
import { createGhostTracker, type LapNews, type Pose } from './ghost'
import { createInputReader } from './input'
import { createCarTrack, RIVAL_DELAY_MS } from './interp'
import { MAX_RACE_MS, PLAYERS, parseMsg, stWire, type Phase, type ResumeMsg, type Side, type StMsg, type Times } from './protocol'
import { decide, formatRaceTime, gapMs, lapTimes, newProgress, raceStats, standings, updateProgress, type Progress, type RaceOutcome } from './race'
import { loadFin, loadMe, loadResult, storageGet, storageRemove, storageSet, type Result } from './store'
import type { Track } from './track'
import { trackById, type CircuitId } from './tracks'

export { createInputReader }

export type RacerView = { car: Car; progress: Progress; name: string; side: Side }
export type RcView = {
  track: Track
  laps: number
  me: RacerView
  /** Rivales interpolados (array para N; hoy, uno). */
  rivals: RacerView[]
  phase: Phase
  /** Ms que faltan para el «¡Ya!» (0 fuera de la cuenta atrás). */
  countdownMs: number
  /** Mi tiempo de carrera (al terminar, mi tiempo final). */
  raceMs: number
  /** Clasificación por jugador ('host' | 'guest'). */
  order: string[]
  /** Diferencia con el rival: positivo = voy detrás esos ms; negativo = voy delante. */
  gapMs: number | null
  transport: 'p2p' | 'relay' | 'store'
  rttMs: number | null
  result: RaceOutcome | null
  finishTimes: Record<string, number | null>
  /** En cuenta atrás, carrera o tras mi llegada: hace ≥ SILENCE_MS que no se oye al rival. Mi coche sigue igual. */
  rivalSilent: boolean
  /** Mi mejor vuelta corriendo a mi lado (solo se ve). */
  ghost?: Pose | null
  /** La última vuelta cerrada, comparada con mi mejor. */
  lapNews?: LapNews | null
  /** Choques que llevo (para la sacudida y la vibración). */
  crashes?: number
}

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

export type RacingOptions = {
  /** Vueltas (por defecto `raceLaps()`). */
  laps?: number
  /** Pad táctil en uso: se acelera solo mientras no se frena. */
  autoThrottle?: () => boolean
}

const DT = 1 / TICK_HZ
const TICK_MS = 1000 / TICK_HZ
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5
const HELLO_MS = 1000
/** "hi" extra tras ready(), para tener pronto la primera medida de latencia. */
const FIRST_HELLO_MS = 200
/** Ticks entre st: 30/s en p2p, 15/s en el relé. */
const SEND_EVERY = { p2p: 2, relay: 4, store: 4 } as const
/** Diferencia de `seq` a partir de la cual un st «antiguo» se toma por un reinicio del rival. */
const SEQ_RESTART_GAP = 1_000_000
/** Media móvil de la ida y vuelta, y tope de la latencia que se compensa. */
const RTT_ALPHA = 0.2
const MAX_LATENCY_MS = 250
/** Cada cuánto repite el invitado su `fin` hasta el acuse, y el anfitrión su `over`. */
const FIN_EVERY_MS = 250
const OVER_EVERY_MS = 500
/** Cada cuánto se guardan mi coche y mi progreso en sessionStorage. */
const SAVE_EVERY_MS = 500
/** Un anfitrión recargado con carrera en curso espera el 'resume' del invitado este tiempo antes de dar otra salida. */
const RESUME_WAIT_MS = 3000
/** El 'resume' solo vale durante este tiempo desde ready(). */
const RESUME_WINDOW_MS = 15_000
/** Sin medida de latencia aún, un 'resume' se deja para el siguiente (llega uno por segundo) hasta este tiempo desde ready(). */
const RESUME_NO_RTT_MS = 1500
/** El invitado ya con salida fijada sigue pidiendo 'resume' mientras la salida del anfitrión se aparte de la suya más de esto (ms). */
const RESUME_AGREE_MS = 1000
/** Los golpes seguidos (rebotar contra el mismo muro) cuentan como un solo choque. */
const CRASH_COOLDOWN_MS = 300
const IDLE: CarInput = { throttle: 0, steer: 0, handbrake: false }

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const slotOf = (s: Side) => (s === 'host' ? 0 : 1)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const newEpoch = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36)

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle de la carrera sin dibujo. Cada lado simula a TICK_HZ con pasos fijos **su coche** con
 * su entrada y manda su estado (`st`); el coche rival se dibuja interpolado y solo sirve para
 * dibujarlo y para el choque, que cada uno aplica a su coche (`bumpCar`).
 *
 * Salida: cuando los dos están listos (el anfitrión ha oído un st del invitado), el anfitrión
 * fija `goAt = ahora + COUNTDOWN_MS` y manda en cada st `cd` (lo que falta para el «¡Ya!»); el
 * invitado toma `goAt = llegada + cd − latencia`. Antes de `goAt` el coche no se mueve. Cada uno
 * mide `raceMs = ahora − goAt` con su reloj.
 *
 * Llegada: el invitado manda `fin {ms}` (pendiente en sessionStorage, repetido hasta `fack`);
 * el anfitrión decide con `decide` y su reloj y manda `over` (repetido). Los dos llaman a
 * `session.finish` desde su perspectiva.
 *
 * Recarga: mi coche y mi progreso se guardan en sessionStorage y se recuperan; el invitado
 * recupera la salida con el `cd` (negativo) del anfitrión, y el anfitrión recargado, con el
 * `resume` del invitado (como el baloncesto). Nadie manda nada hasta `ready()`.
 */
export function startRacing(
  session: MatchSession,
  circuit: CircuitId,
  onFrame: (v: RcView) => void,
  clock: Clock = defaultClock,
  opts: RacingOptions = {},
): { ready(): void; stop(): void } {
  const track = trackById(circuit)
  const laps = opts.laps ?? raceLaps()
  const isHost = session.isHost
  const me: Side = isHost ? 'host' : 'guest'
  const rival = other(me)
  const net = session.net
  const transport = (): RcView['transport'] => net.transport?.() ?? 'p2p'
  const readInput = createInputReader(session.input, opts.autoThrottle)
  const id = session.matchId
  const meKey = `rc-me:${id}`
  const finKey = `rc-fin:${id}`
  /** Marca del anfitrión: hubo salida en esta partida (solo entonces se acepta un 'resume'). */
  const liveKey = `rc-live:${id}`
  const overKey = `rc-over:${id}`

  let stopped = false
  let isReady = false
  let readyAt: number | null = null
  let finished = false
  const cancels: (() => void)[] = []

  // ---- mi coche ----
  const gridCar = () => newCar(track, slotOf(me))
  let car = gridCar()
  let prog = newProgress(track, car)
  const saved = loadMe(meKey)
  if (saved) {
    car = saved.car
    prog = saved.progress
  }

  const ghost = createGhostTracker(track, circuit)
  let crashes = 0
  let lastCrashAt = -Infinity
  function countCrash(now: number) {
    if (!car.hit || now - lastCrashAt < CRASH_COOLDOWN_MS) return
    lastCrashAt = now
    crashes++
  }

  // ---- salida, llegada y resultado ----
  /** Instante del «¡Ya!» en mi reloj. */
  let goAt: number | null = null
  /** Resultado del anfitrión. El anfitrión recargado tras decidirlo lo repite igual. */
  let result: Result | null = isHost ? loadResult(overKey) : null
  /** Mi reloj de carrera al conocerse el resultado: desde ahí la vista ya no cuenta. */
  let endRaceMs: number | null = null
  // Anfitrión.
  const epoch = newEpoch()
  const resumeAllowed = isHost && !result && storageGet(liveKey) !== null
  let resumed = false
  /** Primer st del invitado tras ready(): está listo. */
  let guestHeardAt: number | null = null
  /** Tiempo del invitado recibido en un `fin` (lo que cuenta para decidir). */
  let guestFin: number | null = null
  let lastOverAt = -Infinity
  // Invitado.
  let hostEpoch: string | null = null
  const oldEpochs = new Set<string>()
  /** Menor `llegada + cd` visto (filtra el jitter); `goAt` = esto − latencia. */
  let goBase: number | null = null
  /** Salida fijada: ya ha llegado y la latencia estaba medida; no se mueve más. */
  let goFinal = false
  let pendingFin: number | null = isHost ? null : loadFin(finKey)
  let resumeReq: { at: number } | null = null

  // ---- rival ----
  const rivalTrack = createCarTrack()
  let rivalKnown = false
  const rivalGrid = newCar(track, slotOf(rival))
  let rivalLap = 0
  let rivalDist = newProgress(track, rivalGrid).dist
  let rivalFinSeen: number | null = null
  /** Traza del rival hecha aquí con los `dist` recibidos y mi reloj de carrera (la traza no viaja). */
  const rivalTrace: number[] = []
  const traceMax = Math.ceil(((laps + 1) * track.length) / TRACE_STEP)
  let lastSeq = -1
  // Empieza en la hora de pared: tras recargar, sigue por encima de lo que ya vio el rival.
  let seq = Date.now()

  let frames = 0
  let acc = 0
  let last = clock.now()
  let running = false
  let lastSave = -Infinity

  // ---- latencia ----
  let rtt: number | null = null
  let lastHeard: number | null = null
  let firstHiAt: number | null = null
  const latencyMs = () => (rtt === null ? 0 : Math.min(MAX_LATENCY_MS, Math.max(0, rtt / 2)))

  // Pestaña oculta: no se manda nada ni se simula.
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  let hidden = pageHidden()
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      hidden = pageHidden()
      // Sin mirar no se conduce: la vuelta en curso no cuenta. Aquí y no en el bucle, que puede
      // estar congelado todo el rato que la pestaña no se ve.
      if (hidden) ghost.discard()
      else if (isReady) sendHi()
    }
    document.addEventListener('visibilitychange', onVisibility)
    cancels.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }
  const active = () => isReady && !hidden

  function phase(now: number): Phase {
    if (result) return 'over'
    if (prog.finishMs !== null) return 'finished'
    if (goAt === null) return 'waiting'
    return now < goAt ? 'countdown' : 'racing'
  }
  const raceNow = (now: number) => (goAt === null ? 0 : Math.max(0, now - goAt))
  const rivalFinish = () => (isHost ? (guestFin ?? rivalFinSeen) : rivalFinSeen)
  const knownTimes = (): Times => ({ [me]: prog.finishMs, [rival]: rivalFinish() }) as Times

  const send = (data: unknown) => {
    if (!stopped) net.send(data)
  }
  function sendHi() {
    const ts = clock.now()
    if (firstHiAt === null) firstHiAt = ts
    send({ t: 'hi', ts })
  }
  function sendSt(now: number) {
    if (!active() || result) return
    const host: Partial<StMsg> = isHost
      ? { epoch, phase: phase(now), ...(goAt !== null ? { cd: Math.max(-MAX_RACE_MS, Math.min(COUNTDOWN_MS, goAt - now)) } : {}) }
      : {}
    const fin = prog.finishMs !== null ? { fin: prog.finishMs } : {}
    send(stWire({ seq: ++seq, car, lap: prog.lap, dist: prog.dist, ...fin, ...host }))
  }
  function sendFin() {
    if (!isHost && pendingFin !== null && !result && isReady) send({ t: 'fin', ms: pendingFin })
  }
  function sendOver(now: number, force = false) {
    if (!result || !isReady || (!force && now - lastOverAt < OVER_EVERY_MS)) return
    lastOverAt = now
    send({ t: 'over', winner: result.winner, times: result.times })
  }
  function sendResume(now: number) {
    if (!resumeReq || goAt === null || result || !active()) return
    if (now - resumeReq.at >= RESUME_WINDOW_MS) {
      resumeReq = null
      return
    }
    const ph = phase(now)
    if (ph !== 'countdown' && ph !== 'racing' && ph !== 'finished') return
    send({ t: 'resume', phase: ph, goAgoMs: clamp(now - goAt, -COUNTDOWN_MS, MAX_RACE_MS), finish: knownTimes() })
  }

  function saveMe() {
    if (goAt !== null && !result) storageSet(meKey, JSON.stringify({ car, progress: prog }))
  }

  function setResult(r: Result) {
    if (result) return
    result = r
    endRaceMs = raceNow(clock.now())
    pendingFin = null
    storageRemove(meKey)
    storageRemove(finKey)
    storageRemove(liveKey)
    if (isHost) {
      storageSet(overKey, JSON.stringify(r))
      sendOver(clock.now(), true)
    }
  }
  /** `session.finish` desde mi perspectiva: «m:ss.d-m:ss.d», anfitrión primero; DNF quien no terminó. */
  function finishOnce() {
    if (finished || !result) return
    finished = true
    const r = result
    const score = PLAYERS.map((p) => (r.times[p] === null ? 'DNF' : formatRaceTime(r.times[p]))).join('-')
    const stats = raceStats(r.times[me], r.times[rival], lapTimes(prog, track))
    session.finish({ winner: r.winner === 'draw' ? 'draw' : r.winner === me ? 'me' : 'opponent', score, stats })
  }

  // ---- anfitrión: salida y decisión ----

  function hostTryStart(now: number) {
    if (!isHost || goAt !== null || result || guestHeardAt === null || !active()) return
    // Recargado a mitad de carrera: se espera un poco al 'resume' del invitado.
    if (resumeAllowed && now - guestHeardAt < RESUME_WAIT_MS) return
    car = gridCar()
    prog = newProgress(track, car)
    goAt = now + COUNTDOWN_MS
    storageSet(liveKey, '1')
    sendSt(now)
  }

  /**
   * El anfitrión recién arrancado adopta la salida del invitado. El invitado solo manda 'resume'
   * cuando ve que el anfitrión ha recargado con una carrera en marcha, así que se acepta aunque
   * este anfitrión no tenga la marca `rc-live` (pestaña nueva) o ya haya dado su propia salida
   * (no llegó el 'resume' a tiempo): el anfitrión nunca corre una salida que el invitado no sigue.
   * Su coche sigue donde esté (en la parrilla si perdió lo guardado): paga haber salido.
   */
  function onResume(m: ResumeMsg, now: number) {
    if (resumed || result || prog.finishMs !== null || readyAt === null) return
    if (now - readyAt >= RESUME_WINDOW_MS) return
    if (rtt === null && now - readyAt < RESUME_NO_RTT_MS) return
    resumed = true
    goAt = now - m.goAgoMs - latencyMs()
    running = false
    // El reloj de carrera salta: la vuelta a medias no vale.
    ghost.discard()
    storageSet(liveKey, '1')
    if (guestFin === null && m.finish.guest !== null) guestFin = m.finish.guest
    sendSt(now)
  }

  function hostDecide(now: number) {
    if (!isHost || result || goAt === null) return
    const times: Times = { host: prog.finishMs, guest: guestFin }
    const known = PLAYERS.map((p) => times[p]).filter((v): v is number => v !== null)
    // Cuándo cruzó el primero, en mi reloj.
    const first = known.length ? goAt + Math.min(...known) : null
    const o = decide(times, first, now)
    if (o.done && o.winner !== null) setResult({ winner: o.winner as Side | 'draw', times })
  }

  function onFin(ms: number, now: number) {
    if (result) return sendOver(now)
    if (guestFin === null) guestFin = ms
    if (isReady) send({ t: 'fack', ms })
  }

  // ---- invitado: epoch y salida del anfitrión ----

  /** Parte del anfitrión de un st. Devuelve false si es de un anfitrión ya sustituido. */
  function onHostPart(msg: StMsg, now: number): boolean {
    if (msg.epoch === undefined || oldEpochs.has(msg.epoch)) return false
    if (msg.epoch !== hostEpoch) {
      if (hostEpoch !== null) {
        // El anfitrión ha recargado: sus seq son otros y le pido que siga con mi salida.
        oldEpochs.add(hostEpoch)
        lastSeq = -1
        if (isReady && goAt !== null && !result) {
          resumeReq = { at: now }
          sendResume(now)
        }
      }
      hostEpoch = msg.epoch
      goBase = null
    }
    // Lo recibido antes de ready() (el historial del canal) no sirve para medir tiempos.
    if (msg.cd !== undefined && isReady) {
      const b = now + msg.cd
      if (!goFinal) {
        resumeReq = null
        goBase = goBase === null ? b : Math.min(goBase, b)
        goAt = goBase - latencyMs()
        if (rtt !== null && now >= goAt) goFinal = true
      } else if (goAt !== null && Math.abs(b - latencyMs() - goAt) <= RESUME_AGREE_MS) {
        // Hasta que el anfitrión recargado no siga mi salida, le sigo mandando 'resume'.
        resumeReq = null
      }
    }
    return true
  }

  function recordRivalTrace(now: number) {
    if (goAt === null || now < goAt || rivalDist < 0) return
    const t = Math.max(0, Math.round(now - goAt - latencyMs()))
    const k = Math.min(traceMax, Math.floor(rivalDist / TRACE_STEP))
    while (rivalTrace.length <= k) rivalTrace.push(t)
  }

  function onSt(msg: StMsg, now: number) {
    if (!isHost && !onHostPart(msg, now)) return
    // Un seq mucho menor que el último es un rival reiniciado (otro reloj), no uno atrasado.
    if (msg.seq <= lastSeq && lastSeq - msg.seq <= SEQ_RESTART_GAP) return
    lastSeq = msg.seq
    rivalTrack.push(msg.car, now)
    rivalKnown = true
    rivalLap = msg.lap
    rivalDist = msg.dist
    if (msg.fin !== undefined) rivalFinSeen = msg.fin
    recordRivalTrace(now)
    if (isHost && isReady && guestHeardAt === null) guestHeardAt = now
    if (isHost) sendOver(now)
  }

  // ---- bucle ----

  const drawnRival = (now: number): Car => (rivalKnown ? rivalTrack.sample(now, RIVAL_DELAY_MS[transport()]) : null) ?? { ...rivalGrid }

  function onMyFinish(now: number) {
    saveMe()
    if (!isHost) {
      pendingFin = prog.finishMs
      storageSet(finKey, JSON.stringify(pendingFin))
      sendFin()
    }
    sendSt(now)
  }

  function simulate(now: number, elapsed: number) {
    const ph = phase(now)
    // Solo cuentan las vueltas corridas enteras en carrera.
    if (ph !== 'racing') ghost.discard()
    if (!active() || goAt === null || (ph !== 'racing' && ph !== 'finished')) {
      running = false
      acc = 0
      return
    }
    if (!running) {
      running = true
      acc = Math.max(0, now - goAt)
    } else acc += elapsed
    let n = Math.floor(acc / TICK_MS + 1e-6)
    if (n > MAX_STEPS_PER_TICK) {
      n = MAX_STEPS_PER_TICK
      acc = 0
    } else acc = Math.max(0, acc - n * TICK_MS)
    // Terminado, el coche sigue rodando sin mando.
    let input = ph === 'racing' ? readInput() : IDLE
    if (ph === 'racing' && rivalKnown) {
      const theirs = drawnRival(now)
      // El rebufo lo calcula cada uno con el rival que ve.
      input = { ...input, draft: inDraft(car, theirs) }
      car = bumpCar(car, theirs)
      countCrash(now)
    }
    for (let j = 0; j < n; j++) {
      car = stepCar(car, input, track, DT, prog.i)
      if (ph === 'racing') countCrash(now)
      if (prog.finishMs !== null) continue
      const ms = Math.max(0, Math.round(now - goAt - (n - 1 - j) * TICK_MS))
      prog = updateProgress(prog, track, car, ms, laps)
      if (ph === 'racing') ghost.step(prog, car, ms)
      if (prog.finishMs !== null) onMyFinish(now)
    }
  }

  function gap(now: number, order: string[], rp: Progress, times: Times): number | null {
    if (goAt === null || now < goAt || !rivalKnown) return null
    const mine = times[me]
    const theirs = times[rival]
    if (mine !== null && theirs !== null) return mine - theirs
    const meAhead = order[0] === me
    const ahead = meAhead ? prog : rp
    const behind = meAhead ? rp : prog
    // Nadie ha cruzado aún la salida: no hay diferencia que dar.
    if (ahead.trace.length === 0) return null
    // Cuánto después que el de delante pasa el de detrás por el punto donde está ahora.
    const g = gapMs({ ...ahead, dist: Math.min(ahead.dist, behind.dist) }, behind, raceNow(now))
    return meAhead ? 0 - g : g
  }

  function view(now: number): RcView {
    const ph = phase(now)
    const times = result ? { ...result.times } : knownTimes()
    const L = track.length
    const rp: Progress = {
      lap: rivalLap,
      s: ((rivalDist % L) + L) % L,
      i: 0,
      dist: rivalDist,
      finishMs: times[rival],
      trace: rivalTrace.slice(),
    }
    const order = standings({ [me]: { dist: prog.dist, finishMs: times[me] }, [rival]: { dist: rivalDist, finishMs: times[rival] } })
    return {
      track,
      laps,
      me: { car: { ...car }, progress: prog, name: session.me.name, side: me },
      rivals: [{ car: drawnRival(now), progress: rp, name: session.opponent.name, side: rival }],
      phase: ph,
      countdownMs: ph === 'countdown' && goAt !== null ? goAt - now : 0,
      raceMs: prog.finishMs ?? endRaceMs ?? raceNow(now),
      order,
      gapMs: gap(now, order, rp, times),
      transport: transport(),
      rttMs: rtt === null ? null : Math.round(rtt),
      result: result ? { winner: result.winner, done: true } : null,
      finishTimes: times,
      ghost: ph === 'racing' ? ghost.pose(raceNow(now)) : null,
      lapNews: ghost.news(),
      crashes,
      rivalSilent: (ph === 'countdown' || ph === 'racing' || ph === 'finished') && lastHeard !== null && now - lastHeard >= SILENCE_MS,
    }
  }

  cancels.push(
    clock.every(TICK_MS, () => {
      const now = clock.now()
      const elapsed = now - last
      last = now
      simulate(now, elapsed)
      hostTryStart(now)
      hostDecide(now)
      if (++frames % SEND_EVERY[transport()] === 0) sendSt(now)
      if (now - lastSave >= SAVE_EVERY_MS) {
        lastSave = now
        saveMe()
      }
      onFrame(view(now))
      // Primero se dibuja el final; después se termina.
      finishOnce()
    }),
  )

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg = parseMsg(data)
      if (!msg) return
      const now = clock.now()
      lastHeard = now
      switch (msg.t) {
        case 'hi':
          if (active()) send({ t: 'ho', ts: msg.ts })
          if (isHost) sendOver(now)
          break
        case 'ho':
          if (firstHiAt !== null && msg.ts >= firstHiAt && msg.ts <= now) {
            const s = now - msg.ts
            rtt = rtt === null ? s : rtt + RTT_ALPHA * (s - rtt)
          }
          break
        case 'st':
          onSt(msg, now)
          break
        case 'fin':
          if (isHost) onFin(msg.ms, now)
          break
        case 'fack':
          if (!isHost && pendingFin !== null && msg.ms === pendingFin) {
            pendingFin = null
            storageRemove(finKey)
          }
          break
        case 'over':
          if (!isHost) setResult({ winner: msg.winner, times: msg.times })
          break
        case 'resume':
          if (isHost && isReady) onResume(msg, now)
          break
      }
    }),
  )
  cancels.push(clock.every(FIN_EVERY_MS, sendFin))
  cancels.push(
    clock.every(HELLO_MS, () => {
      const now = clock.now()
      if (active()) sendHi()
      if (isHost) sendOver(now)
      else sendResume(now)
    }),
  )

  return {
    ready() {
      if (isReady || stopped) return
      isReady = true
      readyAt = clock.now()
      if (!hidden) sendHi()
      const cancel = clock.every(FIRST_HELLO_MS, () => {
        cancel()
        if (active()) sendHi()
      })
      cancels.push(cancel)
    },
    stop() {
      if (stopped) return
      saveMe()
      stopped = true
      for (const c of cancels.splice(0)) c()
    },
  }
}
