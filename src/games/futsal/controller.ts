import type { MatchSession } from '../../core/contracts'
import { createTrack, RIVAL_DELAY_MS } from '../airhockey/interp'
import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  GOAL_PAUSE_MS,
  KEEPER_RANGE,
  NO_TOUCH_MS,
  PLAYER_R,
  PLAYER_SPEED,
  SHOT_MIN,
  START_PAUSE_MS,
  STEAL_REACH,
  STUN_MS,
  TICK_HZ,
  keeperY,
} from './config'
import { createInputReader } from './input'
import { createFsStats } from './stats'
import {
  CARRY_DIST,
  drift,
  initialWorld,
  keeperObstacles,
  startPositions,
  step,
  type Body,
  type KeeperLevel,
  type Player,
  type PlayerInput,
  type Side,
  type Vec,
  type World,
} from './physics'
import { parseMsg, stWire, type FsMsg, type StMsg, type WirePlayer } from './protocol'
import { createGuestRole, createHostRole, type Role, type RoleContext } from './roles'

export { createInputReader }

export type FsView = {
  world: World
  mySide: Side
  waiting: boolean
  transport: 'p2p' | 'relay' | 'store'
  rttMs: number | null
  /** Último gol visto en esta sesión (`n` crece con cada gol); null hasta el primero. Solo para el «¡GOL!». */
  lastGoal?: { n: number; by: Side } | null
  /** Mi apuntado con el ratón (punto del mundo); null sin ratón. Solo para la flecha de chute. */
  aim: Vec | null
  /** Dirección (mundo) fijada arrastrando el botón de chutar; null o ausente sin arrastre. */
  aimDir?: Vec | null
}

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

const DT = 1 / TICK_HZ
/** Fracción de SHOT_MIN a partir de la cual un balón que sale de un pie cuenta como chute (el rebote o el roce no). */
const SHOT_SEEN = 0.8
const TICK_MS = 1000 / TICK_HZ
const MID = FIELD_H / 2
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5
/** Lo más que se adelanta un balón recibido en un traspaso (250 ms). */
const MAX_TAKEOVER_MS = MAX_STEPS_PER_TICK * 3 * TICK_MS
const SILENCE_MS = 3000
const HELLO_MS = 1000
/** "hi" extra tras ready(), para tener pronto la primera medida de latencia. */
const FIRST_HELLO_MS = 200
/** Ticks entre st (30/s en p2p, 15/s en el relé). Traspasos, toques, robos y goles se mandan en el acto. */
const SEND_EVERY = { p2p: 2, relay: 4, store: 4 } as const
/** Diferencia de `seq` a partir de la cual un st «antiguo» se toma por un reinicio del rival. */
const SEQ_RESTART_GAP = 1_000_000
/** Media móvil de la ida y vuelta, y tope de la latencia que se compensa. */
const RTT_ALPHA = 0.2
const MAX_LATENCY_MS = 250
/** El balón se dibuja corrigiendo el error poco a poco (una fracción por fotograma); si es mayor, de golpe. */
const SMOOTH = 0.2
const SNAP_ERR = 320
/** Margen (u) para dar por bueno un toque o un robo visto en el otro navegador, además de la latencia. */
const TOUCH_TOL = 40
/** Puntos del recorrido del balón que se guardan para juzgar un grab (40 ticks ≈ 670 ms). */
const PATH_MAX = 40

const LEVELS: readonly KeeperLevel[] = ['facil', 'normal', 'dificil']
const keeperLevelOf = (v: string | undefined): KeeperLevel => (LEVELS.includes(v as KeeperLevel) ? (v as KeeperLevel) : 'normal')
const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
/** Mitad del campo en la que está un punto: la de abajo es la del anfitrión. */
const halfOf = (p: Vec): Side => (p.y >= MID ? 'host' : 'guest')
/** Balón parado en el centro de la mitad de `side` (saque tras un gol o tras recargar). */
const kickoffBall = (side: Side): Body => ({ x: FIELD_W / 2, y: side === 'host' ? 0.75 * FIELD_H : 0.25 * FIELD_H, vx: 0, vy: 0 })
/** Balón llevado por `p`. */
const carried = (p: Player): Body => ({ x: p.x + p.fx * CARRY_DIST, y: p.y + p.fy * CARRY_DIST, vx: p.vx, vy: p.vy })
const IDLE: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }
const toWire = (p: Player): WirePlayer => ({
  x: p.x,
  y: p.y,
  vx: p.vx,
  vy: p.vy,
  fx: p.fx,
  fy: p.fy,
  state: p.state,
  stateMs: p.stateMs,
  charge: p.charge,
  dribbleCd: p.dribbleCd,
  stealCd: p.stealCd,
})

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle del fútbol sala sin dibujo, con autoridad repartida (lección del air hockey: con un
 * anfitrión que lo simula todo, el balón atraviesa al jugador del invitado por el lag).
 *
 * Cada lado simula a TICK_HZ con pasos fijos su jugador (con su entrada, sin retraso) y su
 * portero, con `step(…, { local: yo })`: el jugador rival y su portero son los últimos que
 * llegaron por la red. El balón lo simula su dueño (`own`): quien lo lleva o, suelto, el lado
 * en cuya mitad está; `hseq` cuenta los cambios de dueño y gana el estado con mayor `hseq`.
 * El que no es dueño estima el balón (mismo `step`, que ya choca con los porteros y deja que
 * solo mi jugador lo toque): si lo toco en mi vista lo tomo al instante y pido el traspaso
 * (`grab`); el dueño lo acepta o lo rechaza subiendo `hseq`. Los robos los decide la víctima
 * (`steal` → traspaso o `stun`). Los goles los detecta el dueño; el anfitrión lleva marcador,
 * reloj, gol de oro y final (ver roles.ts). `opts.world` fija el mundo inicial (tests).
 *
 * Arranque: ningún lado manda nada hasta `ready()` (campo dibujado), y cada uno está en
 * espera hasta el primer mensaje del otro.
 */
export function startFutsal(
  session: MatchSession,
  onFrame: (v: FsView) => void,
  clock: Clock = defaultClock,
  opts?: { world?: World; touchAim?: () => Vec | null },
): { ready(): void; stop(): void } {
  const isHost = session.isHost
  const me: Side = isHost ? 'host' : 'guest'
  const rival = other(me)
  const net = session.net
  const transport = (): FsView['transport'] => net.transport?.() ?? 'p2p'
  const readInput = createInputReader(session.input, me, opts?.touchAim)

  let stopped = false
  let finished = false
  let isReady = false
  let readyAt: number | null = null
  let lastHeard: number | null = null
  const cancels: (() => void)[] = []

  // ---- mundo local ----
  const base = opts?.world ? structuredClone(opts.world) : initialWorld()
  let world: World = { ...base, keeperLevel: keeperLevelOf(session.options.keeper), ballHist: [] }
  /** Cambios de dueño del balón y dueño tras el último. Al empezar: quien lo lleve o el de su mitad. */
  let hseq = 0
  let own: Side = world.owner ?? halfOf(world.ball)
  /** hseq del último saque tras un gol. */
  let lastKo = 0
  /** Mayor `hseq` visto en el rival: si llega al de mi traspaso, ya lo tiene. */
  let rivalHseq = -1
  /** Traspaso que hice y el rival aún no ha confirmado: se repite en cada st, con su edad. */
  let handoff: { hseq: number; b: Body; hold: boolean; at: number } | null = null
  /** Toque optimista sobre el balón del rival, a la espera de que lo acepte o lo rechace. */
  let grab: { hseq: number } | null = null
  /** Corrección que aún se dibuja en el balón. */
  let corr: Vec = { x: 0, y: 0 }
  let drawn = false
  /** Ha llegado algún estado del rival: hasta entonces se dibuja su jugador del mundo inicial. */
  let rivalKnown = false
  const rivalTrack = createTrack()
  const keeperTrack = createTrack()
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
  /** Último regate propio (instantes de mi reloj), para decidir un robo con la latencia. */
  let dribble: { from: number; to: number } | null = null
  /**
   * Recorrido reciente de mi balón suelto siendo su dueño (instantes de mi reloj). Un grab llega
   * una latencia tarde: para entonces el balón, que aquí no choca con el jugador rival, ya ha
   * seguido de largo; se juzga con dónde estuvo el balón, no solo con dónde está.
   */
  let path: { t: number; x: number; y: number }[] = []
  /** Cuándo tomó mi jugador el balón siendo yo el dueño: un grab del rival que llega dentro de la latencia tocó antes. */
  let ownTouchAt: number | null = null
  /** Gol que vi en mi estimación con un grab pendiente: cuenta si el dueño acepta el grab. */
  let pendingGoal: { next: World; scorer: Side } | null = null
  /** Estadísticas locales (empiezan de cero al recargar). */
  const stats = createFsStats(me)
  /** Marcador del fotograma anterior (null = aún no he dibujado) y último gol visto. */
  let seenScore: Record<Side, number> | null = null
  let lastGoal: { n: number; by: Side } | null = null
  let frames = 0
  let acc = 0
  let last = clock.now()
  let running = false
  /** Último apuntado leído (mundo); la flecha de chute lo usa. */
  let lastAim: Vec | null = null
  let lastAimDir: Vec | null = null

  // ---- latencia ----
  let rtt: number | null = null
  let firstHiAt: number | null = null
  const latencyMs = () => (rtt === null ? 0 : Math.min(MAX_LATENCY_MS, Math.max(0, rtt / 2)))

  /** Una pulsación anterior no dispara nada: el mundo parte del contador actual de la entrada. */
  function seedPresses() {
    const i = readInput()
    world = { ...world, lastPresses: { ...world.lastPresses, [me]: { dribble: i.dribble, steal: i.steal } } }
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

  const finishOnce = (w: Pick<World, 'over' | 'score'>) => {
    if (finished || !w.over) return
    finished = true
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
    const b = mine ? world.ball : handoff?.b
    const hold = mine ? world.owner === me : handoff?.hold
    const age = !mine && handoff ? clock.now() - handoff.at : undefined
    send(
      stWire({
        seq: ++seq,
        pl: toWire(world.players[me]),
        kx: world.keepers[me].x,
        hseq,
        own,
        ko: lastKo,
        ...(b ? { b, hold } : {}),
        ...(age !== undefined ? { age } : {}),
        ...(stunOut && clock.now() - stunOut.at < STUN_MS ? { stun: stunOut.n } : {}),
        ...role.stExtra(),
        ...over,
      }),
    )
  }
  /** Repite el intento de robo mientras mi jugador siga robando y el balón lo lleve el rival. */
  const sendSteal = () => {
    if (stealing === null) return
    if (world.players[me].state !== 'steal' || world.owner !== rival) stealing = null
    else if (active()) send({ t: 'steal', n: stealing })
  }
  const sendGrab = () => {
    if (grab && active()) send({ t: 'grab', hseq: grab.hseq })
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
    kickoffBall,
    sendSt,
    send,
    finishOnce,
    seedPresses,
    resetSeq: () => (lastSeq = -1),
    stopTick: () => cancelTick(),
  }
  const role: Role = isHost ? createHostRole(ctx) : createGuestRole(ctx)

  // ---- balón ----

  /** Dónde se dibuja el balón sin corrección: si lo lleva el rival, pegado a su jugador dibujado. */
  function visualBall(now: number): Body {
    if (world.owner !== rival) return world.ball
    // El rival se dibuja con retraso: su balón llevado podría caer encima de mi jugador. Como
    // con el balón suelto, nunca se dibuja dentro de él (se aparta hasta tocarlo).
    const b = carried(drawnRival(now))
    const mp = world.players[me]
    const min = PLAYER_R + BALL_R
    const d = dist(b, mp)
    if (d >= min) return b
    const ux = d > 1e-9 ? (b.x - mp.x) / d : 0
    const uy = d > 1e-9 ? (b.y - mp.y) / d : me === 'host' ? -1 : 1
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

  /**
   * Adelanta un balón suelto `ms` con los porteros como obstáculo; se para si llega a mi
   * jugador (lo tomará el paso siguiente): así lo estimado nunca atraviesa a mi jugador.
   */
  function advanceLoose(b: Body, ms: number): Body {
    let p = { ...b }
    let left = ms / 1000
    const obstacles = keeperObstacles(world)
    const mp = world.players[me]
    const canTouch = world.noTouch[me] <= 0 && mp.state !== 'stunned'
    while (left > 1e-9) {
      if (canTouch && dist(p, mp) < PLAYER_R + BALL_R) break
      const d = Math.min(left, DT)
      left -= d
      p = drift(p, d, obstacles)
    }
    return p
  }

  /** Balón del rival (dueño) recibido: lo llevado se pega a su jugador; lo suelto, adelantado por la latencia. */
  function setRivalBall(b: Body, hold: boolean) {
    world = { ...world, owner: hold ? rival : null, ball: hold ? { ...b } : advanceLoose(b, latencyMs()) }
  }

  /** Me toca el balón por un traspaso: llevado (robo aceptado) o suelto, adelantado lo que tardó. */
  function takeOver(b: Body, hold: boolean, ageMs: number) {
    if (hold) {
      const p = world.players[me]
      const np: Player = p.state === 'steal' ? { ...p, state: 'free', stateMs: 0 } : p
      world = {
        ...world,
        owner: me,
        players: { ...world.players, [me]: np },
        ball: carried(np),
        noTouch: { ...world.noTouch, [rival]: NO_TOUCH_MS },
      }
    } else {
      world = { ...world, owner: null, ball: advanceLoose(b, Math.min(MAX_TAKEOVER_MS, latencyMs() + ageMs)) }
    }
  }

  /** Cedo el balón al rival con su estado completo (cruza al otro campo suelto, o se lo lleva). */
  function handOff(hold: boolean) {
    hseq += 1
    own = rival
    handoff = { hseq, b: { ...world.ball }, hold, at: clock.now() }
    sendSt()
  }

  /** Traspaso del balón llevado al rival (toque aceptado o robo). `stolen`: yo lo llevaba. */
  function giveBall(stolen: boolean) {
    const p = world.players[me]
    const mine: Player = { ...p, charging: false, charge: 0, ...(p.state === 'dribble' ? { state: 'free' as const, stateMs: 0 } : {}) }
    world = {
      ...world,
      owner: rival,
      players: { ...world.players, [me]: mine },
      ball: carried(world.players[rival]),
      noTouch: stolen ? { ...world.noTouch, [me]: NO_TOUCH_MS } : world.noTouch,
    }
    handOff(true)
  }

  /** Gol que detecto siendo dueño: saca el que encaja, con el balón en el centro de su mitad. */
  function onOwnGoal(next: World, scorer: Side) {
    const conceder = other(scorer)
    hseq += 1
    lastKo = hseq
    world = { ...next, ball: kickoffBall(conceder), ballHist: [] }
    role.onOwnGoal(scorer)
    own = conceder
    handoff = conceder === rival ? { hseq, b: { ...world.ball }, hold: false, at: clock.now() } : null
    sendSt()
  }

  /** El rival marcó un saque nuevo: mi jugador y mi portero vuelven a su sitio y empieza la pausa. */
  function kickoffReset() {
    const fresh = startPositions()
    world = {
      ...world,
      players: { ...world.players, [me]: fresh.players[me] },
      keepers: { ...world.keepers, [me]: fresh.keepers[me] },
      owner: null,
      noTouch: { host: 0, guest: 0 },
      pauseMs: Math.max(0, GOAL_PAUSE_MS - latencyMs()),
    }
  }

  /** Un paso fijo de mi lado. */
  function stepOnce(input: PlayerInput) {
    const now = clock.now()
    const inputs = me === 'host' ? { host: input, guest: IDLE } : { host: IDLE, guest: input }
    const authority = own === me
    const prev = world
    let r = step(world, inputs, DT, { local: me })
    if (r.goal && authority) return onOwnGoal(r.world, r.goal)
    if (r.goal) {
      // Gol en mi estimación: lo decide el dueño. El balón se queda donde estaba; si es tras
      // mi toque optimista, el gol queda pendiente de que el dueño acepte el grab.
      if (grab && !pendingGoal) pendingGoal = { next: { ...r.world, ballHist: [] }, scorer: r.goal }
      r = step({ ...world, owner: null, ball: { ...world.ball, vx: 0, vy: 0 } }, inputs, DT, { local: me })
      if (r.goal) return
    }
    const shownBefore = visualBall(now)
    world = r.world
    if (authority && world.owner === null) {
      path.push({ t: now, x: world.ball.x, y: world.ball.y })
      if (path.length > PATH_MAX) path.shift()
    } else if (!authority) path = []
    if (prev.owner === rival && world.owner !== rival) carryCorrection(shownBefore, visualBall(now))

    const mp = world.players[me]
    const was = prev.players[me]
    if (!world.over && prev.pauseMs <= 0) stats.hold(world.owner, DT * 1000)
    // Chute propio: llevaba el balón cargando, ya no lo lleva ni carga, y sale con velocidad de chute.
    if (was.charging && prev.owner === me && world.owner === null && !mp.charging && mp.state !== 'stunned' && Math.hypot(world.ball.vx, world.ball.vy) >= SHOT_MIN * SHOT_SEEN) {
      stats.shot(me)
    }
    if (mp.state === 'dribble') dribble = was.state === 'dribble' && dribble ? { ...dribble, to: now } : { from: now, to: now }
    if (mp.state === 'steal' && was.state !== 'steal' && world.owner === rival) {
      stealing = ++stealN
      sendSteal()
      sendSt()
    }
    let touched = false
    if (world.owner === me && prev.owner !== me) {
      if (authority) {
        touched = true
        ownTouchAt = now
      }
      else {
        // Toque optimista: lo llevo ya y pido el traspaso.
        grab = { hseq }
        sendGrab()
        touched = true
      }
    } else if (authority && prev.owner === me && world.owner !== me) touched = true
    if (authority && world.owner === null && !world.over && halfOf(world.ball) === rival) handOff(false)
    else if (touched) sendSt()
  }

  function applyRival(msg: StMsg, now: number) {
    const pl = msg.pl
    const p: Player = {
      ...pl,
      x: clamp(pl.x, PLAYER_R, FIELD_W - PLAYER_R),
      y: clamp(pl.y, PLAYER_R, FIELD_H - PLAYER_R),
      charging: pl.charge > 0,
    }
    const kx = clamp(msg.kx, FIELD_W / 2 - KEEPER_RANGE, FIELD_W / 2 + KEEPER_RANGE)
    // Chute del rival: dejaba de cargar y su balón sale con velocidad de chute (no es un robo ni un descolocado).
    if (world.players[rival].charging && !p.charging && p.state !== 'stunned' && msg.own === rival && msg.b && msg.hold !== true && Math.hypot(msg.b.vx, msg.b.vy) >= SHOT_MIN * SHOT_SEEN) {
      stats.shot(rival)
    }
    world = { ...world, players: { ...world.players, [rival]: p }, keepers: { ...world.keepers, [rival]: { x: kx, vx: 0 } } }
    rivalTrack.push(p, now)
    keeperTrack.push({ x: kx, y: keeperY(rival) }, now)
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
      const hadGrab = grab !== null
      hseq = msg.hseq
      own = msg.own
      handoff = null
      grab = null
      const pg = pendingGoal
      pendingGoal = null
      const kickoff = msg.ko === msg.hseq && msg.ko > lastKo
      lastKo = Math.max(lastKo, msg.ko)
      if (kickoff) kickoffReset()
      if (own === me) {
        if (kickoff) world = { ...world, ball: msg.b ? { ...msg.b } : kickoffBall(me) }
        else if (hadGrab) {
          // Mi toque se aceptó (o el rival me cedió el balón que ya llevaba): sigo con el mío,
          // y un gol que vi mientras tanto cuenta ahora.
          if (pg) onOwnGoal(pg.next, pg.scorer)
        } else if (msg.b && isReady) takeOver(msg.b, msg.hold === true, msg.age ?? 0)
        else if (!wasOwner) {
          // Me toca sin un balón fiable (recargué, o el rival recargó tras cedérmelo):
          // saco desde mi mitad con la pausa de salida.
          world = { ...world, owner: null, ball: kickoffBall(me), pauseMs: START_PAUSE_MS }
        }
      } else if (msg.b) setRivalBall(msg.b, msg.hold === true)
      else if (world.owner === me) world = { ...world, owner: null }
      // Balón de otro: el historial del portero empieza de nuevo.
      world = { ...world, ballHist: [] }
    } else if (msg.hseq === hseq && own === rival && msg.own === rival && msg.b && !grab) {
      setRivalBall(msg.b, msg.hold === true)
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
    if ((world.owner === null || contested) && world.pauseMs <= 0 && rp.state !== 'stunned' && near) {
      const shownBefore = visualBall(now)
      giveBall(false)
      carryCorrection(shownBefore, visualBall(now))
    } else {
      // Lo toqué antes (o no llegaba): subo hseq para que su vista vuelva a la mía.
      hseq += 1
      sendSt()
    }
  }

  /** Robo del rival: decido yo (la víctima). Contra mi regate, falla y queda descolocado. */
  function onSteal(n: number) {
    if (n <= lastStealDecided || own !== me || world.owner !== me || world.over) return
    const now = clock.now()
    const lat = latencyMs()
    const mp = world.players[me]
    const tol = 2 * PLAYER_R + STEAL_REACH + TOUCH_TOL + (lat / 1000) * PLAYER_SPEED
    if (dist(world.players[rival], mp) >= tol) return
    const dribbling = mp.state === 'dribble' || (dribble !== null && dribble.to >= now - lat - 2 * TICK_MS)
    lastStealDecided = n
    if (dribbling) {
      stunOut = { n: ++stunN, at: now }
      send({ t: 'stun', n: stunN })
    } else {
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
      players: { ...world.players, [me]: { ...p, state: 'stunned', stateMs: STUN_MS, vx: 0, vy: 0, charging: false, charge: 0 } },
    }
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
      lastAim = input.aim
      lastAimDir = input.aimDir ?? null
      for (let i = 0; i < n && !role.ended(); i++) stepOnce(input)
      role.afterSteps()
      if (!role.ended() && ++frames % SEND_EVERY[transport()] === 0) {
        sendSt()
        sendGrab()
        sendSteal()
      }
    }
    const shown = frameWorld(now)
    // El marcador solo es fiable cuando lo manda la autoridad: el anfitrión lo lleva él; el invitado
    // lo adopta con el primer st del anfitrión (al recargar a mitad de partida salta de 0 a N, y eso
    // no es un gol). Hasta entonces no se compara; el primer marcador fiable es la referencia.
    if (isHost || rivalKnown) {
      if (seenScore) {
        const up = (['host', 'guest'] as const).filter((side) => shown.score[side] > seenScore![side])
        // Si suben los dos en un mismo fotograma no se atribuye a nadie (no hay rótulo).
        if (up.length === 1) lastGoal = { n: (lastGoal?.n ?? 0) + 1, by: up[0] }
      }
      seenScore = { ...shown.score }
    }
    onFrame({ aim: lastAim, aimDir: lastAimDir, world: shown, lastGoal, mySide: me, waiting: waiting(), transport: transport(), rttMs: rtt === null ? null : Math.round(rtt) })
    role.afterFrame()
  })
  cancels.push(cancelTick)

  function frameWorld(now: number): World {
    drawn = true
    corr = { x: corr.x * (1 - SMOOTH), y: corr.y * (1 - SMOOTH) }
    const b = visualBall(now)
    const ks = rivalKnown ? keeperTrack.sample(now, RIVAL_DELAY_MS[transport()]) : null
    return {
      ...world,
      ball: { ...b, x: b.x + corr.x, y: b.y + corr.y },
      players: { ...world.players, [rival]: drawnRival(now) },
      keepers: { ...world.keepers, [rival]: ks ? { ...world.keepers[rival], x: ks.x } : world.keepers[rival] },
      ...role.shown(),
    }
  }

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg: FsMsg | null = parseMsg(data)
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
        // Toques, robos y descolocados del historial (antes de ready) ya no valen.
        case 'grab':
          if (isReady && !role.ended()) onGrab(msg)
          break
        case 'steal':
          if (isReady && !role.ended()) onSteal(msg.n)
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
