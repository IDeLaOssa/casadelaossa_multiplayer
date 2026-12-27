import type { MatchSession } from '../../core/contracts'
import { createTrack, RIVAL_DELAY_MS } from '../airhockey/interp'
import {
  BALL_R,
  BASKET_PAUSE_MS,
  COURT_H,
  COURT_W,
  NO_TOUCH_MS,
  PLAYER_R,
  PLAYER_SPEED,
  START_PAUSE_MS,
  STEAL_REACH,
  STUN_MS,
  TICK_HZ,
} from './config'
import { createInputReader } from './input'
import { createBcStats } from './stats'
import {
  CARRY_DIST,
  checkReset,
  cloneWorld,
  driftBall,
  initialWorld,
  onPossessionChange,
  step,
  type Ball,
  type Player,
  type PlayerInput,
  type ShotInFlight,
  type Side,
  type StepEvent,
  type Vec,
  type World,
} from './physics'
import { parseMsg, stWire, type BcMsg, type StMsg, type WirePlayer } from './protocol'
import { createGuestRole, createHostRole, type Role, type RoleContext } from './roles'
import { BLOCK_REACH, advanceShot, blockShot, blockWindow } from './shot'

export { createInputReader }

export type BcView = {
  world: World
  mySide: Side
  waiting: boolean
  transport: 'p2p' | 'relay' | 'store'
  rttMs: number | null
  canBlock: boolean
  /** Última canasta vista en esta sesión (`n` crece con cada una); null hasta la primera. Solo para el «+2/+3». */
  lastBasket?: { n: number; by: Side; points: 2 | 3 } | null
}

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

const DT = 1 / TICK_HZ
const TICK_MS = 1000 / TICK_HZ
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5
/** Lo más que se adelanta un balón recibido en un traspaso (250 ms). */
const MAX_TAKEOVER_MS = MAX_STEPS_PER_TICK * 3 * TICK_MS
const SILENCE_MS = 3000
const HELLO_MS = 1000
/** "hi" extra tras ready(), para tener pronto la primera medida de latencia. */
const FIRST_HELLO_MS = 200
/** Ticks entre st (30/s en p2p, 15/s en el relé). Traspasos, toques, robos, tiros y canastas se mandan en el acto. */
const SEND_EVERY = { p2p: 2, relay: 4, store: 4 } as const
/** Diferencia de `seq` a partir de la cual un st «antiguo» se toma por un reinicio del rival. */
const SEQ_RESTART_GAP = 1_000_000
/** Media móvil de la ida y vuelta, y tope de la latencia que se compensa. */
const RTT_ALPHA = 0.2
const MAX_LATENCY_MS = 250
/** El balón se dibuja corrigiendo el error poco a poco (una fracción por fotograma); si es mayor, de golpe. */
const SMOOTH = 0.2
const SNAP_ERR = 320
/** Margen (u) para dar por bueno un toque, un robo o un tapón visto en el otro navegador, además de la latencia. */
const TOUCH_TOL = 40
/** Puntos del recorrido del balón que se guardan para juzgar un grab (40 ticks ≈ 670 ms). */
const PATH_MAX = 40
/** Margen (jitter) para aceptar un tapón a un tiro ya soltado: vale hasta `blockWindow` + latencia + este margen. */
const BLOCK_GRACE_MS = 100
/** El taponador no tapona en local un tiro al que le quede menos de latencia + este margen: entraría antes de que llegue el aviso. */
const BLOCK_LAND_MARGIN_MS = 50

const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
/** Balón llevado por `p` (a ras de suelo). */
const carried = (p: Player): Ball => ({ x: p.x + p.fx * CARRY_DIST, y: p.y + p.fy * CARRY_DIST, z: 0, vx: p.vx, vy: p.vy, vz: 0 })
const IDLE: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0 }
const toWire = (p: Player): WirePlayer => ({
  x: p.x,
  y: p.y,
  vx: p.vx,
  vy: p.vy,
  fx: p.fx,
  fy: p.fy,
  state: p.state,
  stateMs: p.stateMs,
  meterMs: p.meterMs,
  dribbleCd: p.dribbleCd,
  stealCd: p.stealCd,
})
/** El balón de un tiro en el instante `sh.t` (sin resolverlo si ya ha llegado al aro). */
function shotBall(w: World, sh: ShotInFlight): Ball {
  return advanceShot({ ...w, shot: { ...sh, t: Math.min(sh.t, sh.T - 1e-3) } }, 0).world.ball
}

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle del baloncesto sin dibujo, con autoridad repartida («quien toca decide»), calcado del
 * fútbol sala (futsal/controller.ts).
 *
 * Cada lado simula a TICK_HZ con pasos fijos su jugador con su entrada (`step(…, { local: yo })`);
 * el jugador rival es el último que llegó por la red. El balón lo simula su dueño (`own`):
 * quien lo lleva o, suelto, el último que lo tocó; el tirador es dueño durante el vuelo y del
 * rebote hasta que alguien lo coja. `hseq` cuenta los cambios de dueño y gana el estado con
 * mayor `hseq`. El tiro lo decide el tirador al soltar y lo manda en el acto (`st.shot`); el
 * otro lado lo reproduce con `advanceShot` sin decidir nada (y, si entra, espera en el aro a
 * que el dueño mande el saque). El tapón lo decide quien tapona con lo que ve (`block`) y el
 * tirador lo acepta si llega a tiempo. Toques del balón suelto (`grab`) y robos (`steal` →
 * traspaso o `stun`) como en el fútbol. Las canastas las detecta el tirador; el anfitrión
 * lleva marcador, reloj, canasta de oro y final (roles.ts). `opts.world` fija el mundo inicial
 * (tests).
 *
 * Arranque: ningún lado manda nada hasta `ready()` (pista dibujada), y cada uno está en
 * espera hasta el primer mensaje del otro.
 */
export function startBasketball(
  session: MatchSession,
  onFrame: (v: BcView) => void,
  clock: Clock = defaultClock,
  opts?: { world?: World },
): { ready(): void; stop(): void } {
  const isHost = session.isHost
  const me: Side = isHost ? 'host' : 'guest'
  const rival = other(me)
  const net = session.net
  const transport = (): BcView['transport'] => net.transport?.() ?? 'p2p'
  const readInput = createInputReader(session.input)

  let stopped = false
  let finished = false
  let isReady = false
  let readyAt: number | null = null
  let lastHeard: number | null = null
  const cancels: (() => void)[] = []

  // ---- mundo local ----
  // Los números de tiro empiezan en la hora de pared: tras recargar no se repiten.
  let world: World = { ...cloneWorld(opts?.world ?? initialWorld()), shots: Date.now() }
  /** Cambios de dueño del balón y dueño tras el último. Al empezar: quien lo lleve o lo tocara. */
  let hseq = 0
  let own: Side = world.owner ?? world.lastTouch ?? 'host'
  /** hseq del último saque tras una canasta. */
  let lastKo = 0
  /** Mayor `hseq` visto en el rival: si llega al de mi traspaso, ya lo tiene. */
  let rivalHseq = -1
  /** Traspaso que hice y el rival aún no ha confirmado: se repite en cada st, con su edad. */
  let handoff: { hseq: number; b: Ball; hold: boolean; lt: Side | null; mc: Side | null; at: number } | null = null
  /** Toque optimista sobre el balón del rival, a la espera de que lo acepte o lo rechace. */
  let grab: { hseq: number } | null = null
  /** Tapón optimista (ya aplicado en mi vista), a la espera de que el tirador lo acepte. */
  let blk: { hseq: number; n: number } | null = null
  /** Mi último tiro soltado (instante de mi reloj): el tapón del rival vale hasta 2·latencia + 100 ms. */
  let myShot: { n: number; at: number } | null = null
  /** Último tiro del rival que ya terminó (fallado) en mi vista: un st atrasado con él no lo repite. */
  let doneShot: { by: Side; n: number } | null = null
  /**
   * Bocina (solo anfitrión): cuándo llegó su reloj a 0 y si ya llegó un tiro del invitado soltado
   * después (entonces se termina sin esperar más). Ver `buzzerHold`.
   */
  let zeroAt: number | null = null
  let buzzerLate = false
  /** Corrección que aún se dibuja en el balón. */
  let corr: Vec = { x: 0, y: 0 }
  let drawn = false
  /** Ha llegado algún estado del rival: hasta entonces se dibuja su jugador del mundo inicial. */
  let rivalKnown = false
  const rivalTrack = createTrack()
  let lastSeq = -1
  // Empieza en la hora de pared: tras recargar, sigue por encima de lo que ya vio el rival.
  let seq = Date.now()
  let stunN = Date.now()
  let lastStun = -1
  /** Último descolocado que mandé: va también en mis st durante STUN_MS, por si se pierde el mensaje. */
  let stunOut: { n: number; at: number } | null = null
  /** Intento de robo en curso (se repite mientras dura) y el último intento del rival ya decidido. */
  let stealN = Date.now()
  let stealing: number | null = null
  let lastStealDecided = -1
  /** Último crossover propio (instantes de mi reloj), para decidir un robo con la latencia. */
  let dribble: { from: number; to: number } | null = null
  /** Última finta propia (hasta cuándo duró, en mi reloj): quien salte a ella queda descolocado. */
  let fakedAt: number | null = null
  /**
   * Recorrido reciente de mi balón suelto siendo su dueño (instantes de mi reloj). Un grab llega
   * una latencia tarde: se juzga con dónde estuvo el balón, no solo con dónde está.
   */
  let path: { t: number; x: number; y: number }[] = []
  /** Cuándo tomó mi jugador el balón siendo yo el dueño: un grab del rival que llega dentro de la latencia tocó antes. */
  let ownTouchAt: number | null = null
  /** Estadísticas locales (empiezan de cero al recargar). */
  const stats = createBcStats(me)
  /** Tiros ya contados (`lado:n`): un st repetido o un tiro corregido no cuenta dos veces. */
  const shotsCounted = new Set<string>()
  /** Mayor marcador visto (null = aún no fiable) y última canasta vista. */
  let bestScore: Record<Side, number> | null = null
  let lastBasket: { n: number; by: Side; points: 2 | 3 } | null = null
  let frames = 0
  let acc = 0
  let last = clock.now()
  let running = false

  // ---- latencia ----
  let rtt: number | null = null
  let firstHiAt: number | null = null
  const latencyMs = () => (rtt === null ? 0 : Math.min(MAX_LATENCY_MS, Math.max(0, rtt / 2)))

  /** Una pulsación anterior no dispara nada: el mundo parte del estado actual de la entrada. */
  function seedPresses() {
    const i = readInput()
    world = {
      ...world,
      lastPresses: { ...world.lastPresses, [me]: { dribble: i.dribble, steal: i.steal } },
      shootHeld: { ...world.shootHeld, [me]: i.shoot },
    }
  }
  seedPresses()

  // Pestaña oculta: no se manda nada (el rival ve «Esperando al rival…») y no se simula.
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  let hidden = pageHidden()
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      const was = hidden
      hidden = pageHidden()
      // Si me voy siendo dueño, el balón suelto se queda quieto también para el rival.
      if (hidden && !was && isReady && own === me) {
        if (world.owner === null) world = { ...world, ball: { ...world.ball, vx: 0, vy: 0 } }
        sendSt({}, true)
      }
      if (!hidden && isReady) sendHi()
    }
    document.addEventListener('visibilitychange', onVisibility)
    cancels.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }
  const active = () => isReady && !hidden
  const waiting = () => lastHeard === null || clock.now() - lastHeard >= SILENCE_MS

  const countShot = (by: Side, n: number) => {
    const k = `${by}:${n}`
    if (shotsCounted.has(k)) return
    shotsCounted.add(k)
    stats.shot(by)
  }
  /**
   * Canastas por cambio de marcador, para el «+2/+3» y las estadísticas. Solo cuando el marcador es
   * fiable: el anfitrión lo lleva él; el invitado lo adopta con el primer st del anfitrión (al
   * recargar a mitad de partida salta de 0 a N, y eso no es una canasta). Hasta entonces no se
   * compara; el primer marcador fiable es la referencia. Se compara con el mayor visto, para que
   * un marcador que baja y vuelve a subir (invitado antes de la confirmación) no cuente dos veces.
   */
  function trackScore(score: Record<Side, number>) {
    if (!(isHost || rivalKnown)) return
    if (bestScore) {
      const up = (['host', 'guest'] as const).filter((side) => score[side] > bestScore![side])
      // Si suben los dos en un mismo fotograma, o no es una canasta de 2 o 3, no se atribuye a nadie.
      if (up.length === 1) {
        const by = up[0]
        const d = score[by] - bestScore[by]
        if (d === 2 || d === 3) {
          stats.basket(by, d)
          lastBasket = { n: (lastBasket?.n ?? 0) + 1, by, points: d }
        }
      }
      bestScore = { host: Math.max(bestScore.host, score.host), guest: Math.max(bestScore.guest, score.guest) }
    } else bestScore = { ...score }
  }
  const finishOnce = (w: Pick<World, 'over' | 'score'>) => {
    if (finished || !w.over) return
    finished = true
    trackScore(w.score)
    session.finish({ winner: w.over === me ? 'me' : 'opponent', score: `${w.score.host}-${w.score.guest}`, stats: stats.rows(w.score) })
  }
  const send = (data: unknown) => {
    if (!stopped) net.send(data)
  }
  function sendHi() {
    const ts = clock.now()
    if (firstHiAt === null) firstHiAt = ts
    send({ t: 'hi', ts })
  }

  /** Manda mi estado. `force`: aunque la pestaña esté oculta (el aviso de que me voy, el final). */
  function sendSt(over: Partial<StMsg> = {}, force = false) {
    if (!force && !active()) return
    const mine = own === me
    const ball: Partial<StMsg> = mine
      ? { b: world.ball, hold: world.owner === me, lt: world.lastTouch, mc: world.mustClear, ...(world.shot ? { shot: world.shot } : {}) }
      : handoff
        ? { b: handoff.b, hold: handoff.hold, lt: handoff.lt, mc: handoff.mc, age: clock.now() - handoff.at }
        : {}
    send(
      stWire({
        seq: ++seq,
        pl: toWire(world.players[me]),
        hseq,
        own,
        ko: lastKo,
        ...ball,
        ...(stunOut && clock.now() - stunOut.at < STUN_MS ? { stun: stunOut.n } : {}),
        ...role.stExtra(),
        ...over,
      }),
    )
  }
  /** Repite el intento de robo mientras mi jugador siga robando y el balón lo lleve el rival. */
  const sendSteal = () => {
    if (stealing === null) return
    if (world.players[me].state !== 'steal' || world.owner !== rival || world.shot) stealing = null
    else if (active()) send({ t: 'steal', n: stealing })
  }
  const sendGrab = () => {
    if (grab && active()) send({ t: 'grab', hseq: grab.hseq })
  }
  const sendBlock = () => {
    if (blk && active()) send({ t: 'block', n: blk.n, hseq: blk.hseq })
  }

  const ctx: RoleContext = {
    me,
    matchId: session.matchId,
    now: () => clock.now(),
    readyAt: () => readyAt,
    active,
    getWorld: () => world,
    setWorld: (w) => (world = w),
    isOwner: () => own === me,
    lastKo: () => lastKo,
    hseq: () => hseq,
    restartWithBall,
    sendSt,
    send,
    finishOnce,
    seedPresses,
    resetSeq: () => (lastSeq = -1),
    stopTick: () => cancelTick(),
  }
  const role: Role = isHost ? createHostRole(ctx) : createGuestRole(ctx)

  /** Me toca el balón sin uno fiable (recargué, o el rival recargó): lo llevo yo, con la pausa de salida. */
  function restartWithBall(w: World): World {
    return { ...w, owner: me, lastTouch: me, mustClear: null, shot: null, ball: carried(w.players[me]), pauseMs: START_PAUSE_MS }
  }

  // ---- balón ----

  /** Dónde se dibuja el balón sin corrección: si lo lleva el rival, pegado a su jugador dibujado. */
  function visualBall(now: number): Ball {
    if (world.owner !== rival || world.shot) return world.ball
    // El rival se dibuja con retraso: su balón llevado podría caer encima de mi jugador. Nunca
    // se dibuja dentro de él (se aparta hasta tocarlo).
    const b = { ...carried(drawnRival(now)), z: world.ball.z }
    const mp = world.players[me]
    const min = PLAYER_R + BALL_R
    const d = dist(b, mp)
    if (d >= min) return b
    const ux = d > 1e-9 ? (b.x - mp.x) / d : -1
    const uy = d > 1e-9 ? (b.y - mp.y) / d : 0
    return { ...b, x: mp.x + ux * min, y: mp.y + uy * min }
  }
  function drawnRival(now: number): Player {
    const p = world.players[rival]
    const s = rivalKnown ? rivalTrack.sample(now, RIVAL_DELAY_MS[transport()]) : null
    return s ? { ...p, x: s.x, y: s.y } : p
  }

  /** Lo dibujado pasa de `from` a `to`: el salto se arrastra en `corr` y se corrige poco a poco. */
  function carryCorrection(from: Vec, to: Vec) {
    corr = drawn ? { x: corr.x + from.x - to.x, y: corr.y + from.y - to.y } : { x: 0, y: 0 }
    if (Math.hypot(corr.x, corr.y) > SNAP_ERR) corr = { x: 0, y: 0 }
  }

  // ---- bocina ----

  /** Margen por el retraso del reloj que ve el invitado: llega en st cada SEND_EVERY ticks. */
  const buzzerTolMs = () => SEND_EVERY[transport()] * TICK_MS
  /**
   * El anfitrión no termina por tiempo (reloj en 0, sin empate) hasta 2·latencia + margen tras el
   * 0: el invitado ve el reloj del anfitrión con una latencia de retraso, así que un tiro que
   * soltó viendo aún tiempo puede soltarse hasta una latencia después del 0 y tarda otra en
   * llegar. Cubre también «el rival está cargando»: pasado ese margen, lo que suelte ya es tarde.
   * Con empate, canasta de oro como siempre.
   */
  function buzzerHold(now: number): boolean {
    if (!isHost || buzzerLate || world.golden || world.score.host === world.score.guest) return false
    return zeroAt === null || now - zeroAt <= 2 * latencyMs() + buzzerTolMs() + BLOCK_GRACE_MS
  }
  /**
   * Tiro nuevo del invitado con el reloj del anfitrión ya en 0: ¿lo soltó viendo aún tiempo? Se
   * soltó hacia `now − t − latencia` (reloj del anfitrión) y entonces el invitado veía el reloj de
   * una latencia antes.
   */
  function lateBuzzerShot(s: ShotInFlight, now: number): boolean {
    if (!isHost || zeroAt === null || world.golden) return false
    if (world.shot && world.shot.by === s.by && world.shot.n === s.n) return false
    const lat = latencyMs()
    return now - s.t - 2 * lat > zeroAt + buzzerTolMs()
  }

  /** Adelanta un balón suelto `ms`; se para si llega a mi jugador (lo tomará el paso siguiente). */
  function advanceLoose(b: Ball, ms: number): Ball {
    let p: Ball = { ...b, z: 0, vz: 0 }
    let left = ms / 1000
    const mp = world.players[me]
    const canTouch = world.noTouch[me] <= 0 && mp.state !== 'stunned'
    while (left > 1e-9) {
      if (canTouch && dist(p, mp) < PLAYER_R + BALL_R) break
      const d = Math.min(left, DT)
      left -= d
      p = driftBall(p, d)
    }
    return p
  }

  /**
   * Balón del rival (dueño) recibido: llevado, pegado a su jugador; suelto, adelantado por la
   * latencia; en el aire, su tiro adelantado por la latencia (salvo que ya lo viera terminar).
   */
  function setRivalBall(msg: StMsg) {
    const b = msg.b as Ball
    const base = { lastTouch: msg.lt ?? rival, mustClear: msg.mc ?? null }
    const s = msg.shot
    if (s) {
      if (doneShot && doneShot.by === s.by && doneShot.n === s.n) return
      if (lateBuzzerShot(s, clock.now())) {
        // Soltado después de la bocina: no cuenta y la partida termina ya.
        buzzerLate = true
        return
      }
      countShot(rival, s.n)
      const cur = world.shot && world.shot.by === s.by && world.shot.n === s.n ? world.shot.t : 0
      const sh: ShotInFlight = { ...s, from: { ...s.from }, t: Math.max(cur, s.t + latencyMs()) }
      // Si el rival ya ha tirado, su pausa ha terminado: la mía también (si no, el vuelo no avanzaría).
      world = { ...world, ...base, owner: s.by, shot: sh, ball: shotBall(world, sh), pauseMs: 0 }
      return
    }
    const hold = msg.hold === true
    world = { ...world, ...base, owner: hold ? rival : null, shot: null, ball: hold ? { ...b } : advanceLoose(b, latencyMs()) }
  }

  /** Me toca el balón por un traspaso: llevado (robo aceptado) o suelto, adelantado lo que tardó. */
  function takeOver(msg: StMsg) {
    const b = msg.b as Ball
    const base = { shot: null, mustClear: msg.mc ?? null }
    if (msg.hold) {
      const p = world.players[me]
      const np: Player = p.state === 'steal' ? { ...p, state: 'free', stateMs: 0 } : p
      world = {
        ...world,
        ...base,
        owner: me,
        lastTouch: me,
        players: { ...world.players, [me]: np },
        ball: carried(np),
        noTouch: { ...world.noTouch, [rival]: NO_TOUCH_MS },
      }
    } else {
      const ball = advanceLoose(b, Math.min(MAX_TAKEOVER_MS, latencyMs() + (msg.age ?? 0)))
      world = { ...world, ...base, owner: null, lastTouch: msg.lt ?? rival, ball }
    }
  }

  /** Cedo el balón al rival con su estado completo (suelto o llevado). */
  function handOff(hold: boolean) {
    hseq += 1
    own = rival
    handoff = { hseq, b: { ...world.ball }, hold, lt: world.lastTouch, mc: world.mustClear, at: clock.now() }
    sendSt()
  }

  /** Traspaso del balón al rival que lo toca o lo roba. `stolen`: yo lo llevaba y me lo roba. */
  function giveBall(stolen: boolean) {
    const w = cloneWorld(world)
    const p = w.players[me]
    if (p.state === 'dribble' || p.state === 'shooting') {
      p.state = 'free'
      p.stateMs = 0
    }
    p.meterMs = 0
    onPossessionChange(w, rival, stolen ? 'steal' : 'rebound')
    w.ball = carried(w.players[rival])
    if (stolen) w.noTouch[me] = NO_TOUCH_MS
    world = w
    handOff(true)
  }

  /** Canasta que detecto siendo dueño (el tirador): saca el que encaja, desde el punto de saque. */
  function onOwnBasket(next: World, e: Extract<StepEvent, { type: 'basket' }>) {
    const conceder = other(e.by)
    hseq += 1
    lastKo = hseq
    world = next
    role.onOwnBasket(e.by, e.points)
    own = conceder
    handoff = conceder === rival ? { hseq, b: { ...world.ball }, hold: true, lt: conceder, mc: null, at: clock.now() } : null
    sendSt()
  }

  /** El rival marcó un saque nuevo: mi jugador vuelve a su sitio y empieza la pausa. */
  function kickoffReset(to: Side) {
    const k = checkReset(world, to)
    world = {
      ...k,
      players: { ...k.players, [rival]: world.players[rival] },
      pauseMs: Math.max(0, BASKET_PAUSE_MS - latencyMs()),
    }
  }

  /** Un paso fijo de mi lado. */
  function stepOnce(input: PlayerInput) {
    const now = clock.now()
    const inputs = me === 'host' ? { host: input, guest: IDLE } : { host: IDLE, guest: input }
    const authority = own === me
    const prev = world
    let events: StepEvent[] = []
    const blockMarginMs = latencyMs() + BLOCK_LAND_MARGIN_MS
    const holdTimeUp = buzzerHold(now)
    let next = step(world, inputs, DT, { local: me, events, blockMarginMs, holdTimeUp })
    const basket = events.find((e) => e.type === 'basket')
    if (basket && authority) return onOwnBasket(next, basket)
    if (basket && prev.shot) {
      // Canasta en mi estimación: la decide el dueño. El balón espera en el aro hasta su saque.
      const sh = prev.shot
      events = []
      next = step({ ...prev, shot: { ...sh, t: Math.min(sh.t, sh.T - TICK_MS - 1e-3) } }, inputs, DT, { local: me, events, blockMarginMs, holdTimeUp })
    }
    const shownBefore = visualBall(now)
    world = next
    if (isHost && zeroAt === null && world.clockMs <= 0) zeroAt = now
    if (authority && world.owner === null && !world.shot) {
      path.push({ t: now, x: world.ball.x, y: world.ball.y })
      if (path.length > PATH_MAX) path.shift()
    } else if (!authority) path = []
    if (prev.owner === rival && !prev.shot && world.owner !== rival) carryCorrection(shownBefore, visualBall(now))
    // Un tiro del rival que termina fallado en mi vista: un st atrasado con él ya no lo repite.
    const block = events.find((e) => e.type === 'block')
    if (prev.shot && prev.shot.by === rival && !world.shot && !block && !basket) doneShot = { by: rival, n: prev.shot.n }

    const mp = world.players[me]
    const was = prev.players[me]
    if (mp.state === 'dribble') dribble = was.state === 'dribble' && dribble ? { ...dribble, to: now } : { from: now, to: now }
    if (mp.state === 'fake') fakedAt = now
    let touched = false
    if (world.shot && world.shot.by === me && prev.shot?.n !== world.shot.n) {
      // Acabo de soltar: el tiro (decidido ya) sale en el acto.
      myShot = { n: world.shot.n, at: now }
      countShot(me, world.shot.n)
      touched = authority
    }
    if (block && !authority) {
      // Tapón en mi vista: lo pido al tirador; hasta que conteste, mi vista sigue con él.
      blk = { hseq, n: block.n }
      sendBlock()
    } else if (mp.state === 'steal' && was.state !== 'steal' && world.owner === rival && !world.shot) {
      stealing = ++stealN
      sendSteal()
      touched = true
    }
    if (world.owner === me && prev.owner !== me) {
      if (authority) {
        touched = true
        ownTouchAt = now
      } else if (!blk) {
        // Toque optimista: lo llevo ya y pido el traspaso (con un tapón pendiente, basta con él).
        grab = { hseq }
        sendGrab()
        touched = true
      }
    } else if (authority && prev.owner === me && world.owner !== me) touched = true
    if (touched) sendSt()
  }

  function applyRival(msg: StMsg, now: number) {
    const pl = msg.pl
    const p: Player = {
      ...pl,
      x: clamp(pl.x, PLAYER_R, COURT_W - PLAYER_R),
      y: clamp(pl.y, PLAYER_R, COURT_H - PLAYER_R),
    }
    world = { ...world, players: { ...world.players, [rival]: p } }
    rivalTrack.push(p, now)
    rivalKnown = true
  }

  /** Aplica un st del rival. Devuelve false si es atrasado (se descarta). */
  function onSt(msg: StMsg): boolean {
    const now = clock.now()
    // Un seq mucho menor que el último es un rival reiniciado (otro reloj), no uno atrasado.
    if (msg.seq <= lastSeq && lastSeq - msg.seq <= SEQ_RESTART_GAP) return false
    lastSeq = msg.seq
    applyRival(msg, now)
    if (msg.stun !== undefined && isReady && !role.ended()) onStun(msg.stun)
    if (msg.hseq > rivalHseq) rivalHseq = msg.hseq
    if (handoff && rivalHseq >= handoff.hseq) handoff = null
    const shownBefore = visualBall(now)
    if (msg.hseq > hseq) {
      // Gana el estado con mayor hseq.
      const wasOwner = own === me
      const optimistic = grab !== null || blk !== null
      hseq = msg.hseq
      own = msg.own
      handoff = null
      grab = null
      blk = null
      const kickoff = msg.ko === msg.hseq && msg.ko > lastKo
      lastKo = Math.max(lastKo, msg.ko)
      if (kickoff) kickoffReset(own)
      if (own === me) {
        if (kickoff) {
          // Saque mío: checkReset ya me ha dado el balón.
        } else if (optimistic) {
          // Mi toque o mi tapón se aceptó: sigo con mi vista. Si solté un tiro mientras tanto, sale ya.
          if (world.shot?.by === me) sendSt()
        } else if (msg.b && isReady) takeOver(msg)
        else if (!wasOwner) world = restartWithBall(world)
      } else if (msg.b) setRivalBall(msg)
      else if (world.owner === me) world = { ...world, owner: null }
    } else if (msg.hseq === hseq && own === rival && msg.own === rival && msg.b && !grab && !blk) {
      setRivalBall(msg)
    } else return true
    carryCorrection(shownBefore, visualBall(now))
    return true
  }

  /** El rival tocó en su vista mi balón suelto: lo acepto si es posible; si no, reafirmo el mío. */
  function onGrab(msg: { hseq: number }) {
    if (own !== me || msg.hseq !== hseq || world.over) return
    const now = clock.now()
    const rp = world.players[rival]
    const tol = PLAYER_R + BALL_R + TOUCH_TOL + (latencyMs() / 1000) * PLAYER_SPEED
    const since = now - 2 * latencyMs() - 4 * TICK_MS * SEND_EVERY[transport()]
    const near = dist(rp, world.ball) < tol || path.some((h) => h.t >= since && dist(rp, h) < PLAYER_R + BALL_R + TOUCH_TOL)
    // Si mi jugador lo tomó hace menos de la latencia, el rival lo tocó antes (en su vista): gana él.
    const contested = world.owner === me && ownTouchAt !== null && now - ownTouchAt <= latencyMs() + TICK_MS
    if ((world.owner === null || contested) && !world.shot && world.pauseMs <= 0 && rp.state !== 'stunned' && near) {
      const shownBefore = visualBall(now)
      giveBall(false)
      carryCorrection(shownBefore, visualBall(now))
    } else {
      // Lo toqué antes (o no llegaba): subo hseq para que su vista vuelva a la mía.
      hseq += 1
      sendSt()
    }
  }

  /**
   * Tapón del rival a mi tiro (`n`) o a mi carga (`n = -1`): decido yo, el tirador. Vale si
   * llega mientras cargo, o con el tiro aún en el aire hasta BLOCK_WINDOW_MS + latencia +
   * BLOCK_GRACE_MS tras soltar (todo lo que el taponador pudo ver dentro de su ventana, más lo
   * que tarda el aviso; la ventana depende del tipo de tiro), con el rival a su alcance. Un tapón a
   * la carga que en realidad era una finta descoloca al que salta, salvo que ya esté cargando otra
   * vez: con la carga en marcha manda la carga. Así un tapón visto no se deshace («tapones
   * fantasma»); una canasta ya sumada no se anula (el tiro ya no existe o el hseq cambió). Uno de
   * otra posesión (hseq distinto) se ignora; si no vale, reafirmo.
   */
  function onBlock(msg: { n: number; hseq: number }) {
    if (own !== me || msg.hseq !== hseq || world.over) return
    const now = clock.now()
    const lat = latencyMs()
    const sh = world.shot
    const mp = world.players[me]
    const blockFor = sh ? blockWindow(sh) : -1
    const fresh = sh !== null && sh.by === me && blockFor >= 0 && myShot?.n === sh.n && now - myShot.at <= blockFor + lat + BLOCK_GRACE_MS
    const charging = world.owner === me && !sh && mp.state === 'shooting'
    const target = msg.n === -1 ? charging || fresh : fresh && sh.n === msg.n
    const from = sh ? sh.from : mp
    const reach = dist(world.players[rival], from) < BLOCK_REACH + TOUCH_TOL + (lat / 1000) * PLAYER_SPEED
    // El taponador vio mi estado con una latencia de retraso y su aviso tarda otra: ¿saltó a mi finta?
    if (msg.n === -1 && !sh && !charging && reach && fakedAt !== null && fakedAt >= now - 2 * lat - 2 * TICK_MS) {
      stunRival(now)
      hseq += 1
      sendSt()
    } else if (target && reach) {
      const shownBefore = visualBall(now)
      world = blockShot(world, rival)
      handOff(false)
      carryCorrection(shownBefore, visualBall(now))
    } else {
      hseq += 1
      sendSt()
    }
  }

  /** El rival queda descolocado (saltó a mi crossover o a mi finta). */
  function stunRival(now: number) {
    stunOut = { n: ++stunN, at: now }
    send({ t: 'stun', n: stunN })
  }

  /** Robo del rival: decido yo (la víctima). Contra mi crossover o mi finta, falla y queda descolocado. */
  function onSteal(n: number) {
    if (n <= lastStealDecided || own !== me || world.owner !== me || world.shot || world.over) return
    const now = clock.now()
    const lat = latencyMs()
    const mp = world.players[me]
    const tol = 2 * PLAYER_R + STEAL_REACH + TOUCH_TOL + (lat / 1000) * PLAYER_SPEED
    if (dist(world.players[rival], mp) >= tol) return
    const recent = (at: number | null) => at !== null && at >= now - lat - 2 * TICK_MS
    // Una finta reciente ya no cuenta con otra carga en marcha.
    const justFaked = mp.state !== 'shooting' && recent(fakedAt)
    const beaten = mp.state === 'dribble' || mp.state === 'fake' || recent(dribble?.to ?? null) || justFaked
    lastStealDecided = n
    if (beaten) stunRival(now)
    else {
      const shownBefore = visualBall(now)
      giveBall(true)
      carryCorrection(shownBefore, visualBall(now))
    }
  }

  function onStun(n: number) {
    if (n <= lastStun) return
    lastStun = n
    const p = world.players[me]
    world = {
      ...world,
      players: { ...world.players, [me]: { ...p, state: 'stunned', stateMs: STUN_MS, vx: 0, vy: 0, meterMs: 0 } },
    }
  }

  /** En mi vista, mi jugador puede taponar: el rival carga o acaba de soltar, a mi alcance, y mi robo está listo. */
  function canBlock(): boolean {
    const r = world.players[rival]
    const mp = world.players[me]
    // Como `startActions`: sin robo en recarga ni descolocado, Q no hace nada.
    if (mp.stealCd > 0 || mp.state === 'stunned' || world.pauseMs > 0) return false
    if (dist(mp, r) >= BLOCK_REACH) return false
    const sh = world.shot
    // Misma regla que el tapón local en `step` (blockMarginMs).
    if (sh) return sh.by === rival && sh.t <= blockWindow(sh) && sh.t + latencyMs() + BLOCK_LAND_MARGIN_MS <= sh.T
    return world.owner === rival && r.state === 'shooting'
  }

  // ---- bucle ----

  const cancelTick = clock.every(TICK_MS, () => {
    const now = clock.now()
    const elapsed = now - last
    last = now
    if (role.ended()) {
      role.whileEnded()
    } else if (!active() || waiting()) {
      acc = 0
      running = false
    } else {
      if (!running) {
        running = true
        seedPresses()
      }
      acc += elapsed
      let n = Math.floor(acc / TICK_MS + 1e-6)
      if (n > MAX_STEPS_PER_TICK) {
        n = MAX_STEPS_PER_TICK
        acc = 0
      } else acc = Math.max(0, acc - n * TICK_MS)
      const input = readInput()
      for (let i = 0; i < n && !role.ended(); i++) stepOnce(input)
      role.afterSteps()
      if (!role.ended() && ++frames % SEND_EVERY[transport()] === 0) {
        sendSt()
        sendGrab()
        sendSteal()
        sendBlock()
      }
    }
    const rttMs = rtt === null ? null : Math.round(rtt)
    const shown = frameWorld(now)
    trackScore(shown.score)
    onFrame({ world: shown, mySide: me, waiting: waiting(), transport: transport(), rttMs, canBlock: canBlock(), lastBasket })
    role.afterFrame()
  })
  cancels.push(cancelTick)

  function frameWorld(now: number): World {
    drawn = true
    corr = { x: corr.x * (1 - SMOOTH), y: corr.y * (1 - SMOOTH) }
    const b = visualBall(now)
    return {
      ...world,
      ball: { ...b, x: b.x + corr.x, y: b.y + corr.y },
      players: { ...world.players, [rival]: drawnRival(now) },
      ...role.shown(),
    }
  }

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg: BcMsg | null = parseMsg(data)
      if (!msg) return
      const now = clock.now()
      lastHeard = now
      switch (msg.t) {
        case 'hi':
          if (active()) send({ t: 'ho', ts: msg.ts })
          break
        case 'ho':
          if (firstHiAt !== null && msg.ts >= firstHiAt && msg.ts <= now) {
            const s = now - msg.ts
            rtt = rtt === null ? s : rtt + RTT_ALPHA * (s - rtt)
          }
          break
        // Toques, robos, tapones y descolocados del historial (antes de ready) ya no valen.
        case 'grab':
          if (isReady && !role.ended()) onGrab(msg)
          break
        case 'steal':
          if (isReady && !role.ended()) onSteal(msg.n)
          break
        case 'block':
          if (isReady && !role.ended()) onBlock(msg)
          break
        case 'stun':
          if (isReady && !role.ended()) onStun(msg.n)
          break
      }
      role.onMessage(msg, onSt)
    }),
  )
  cancels.push(
    clock.every(HELLO_MS, () => {
      if (active()) sendHi()
      role.onHello()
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
      role.onStop()
      stopped = true
      for (const c of cancels.splice(0)) c()
    },
  }
}
