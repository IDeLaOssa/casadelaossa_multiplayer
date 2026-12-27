import type { MatchSession } from '../../core/contracts'
import { CONTACT_GAP, HIT_MIN_SPEED, START_PAUSE_MS, TABLE_H, TABLE_W, TICK_HZ, winGoals } from './config'
import { createTrack, RIVAL_DELAY_MS } from './interp'
import { SUM_R, clampToHalf, drift, initialWorld, step, type Body, type Side, type Vec, type World } from './physics'
import { parseMsg, stWire, type AhMsg, type StMsg } from './protocol'
import { createAhStats } from './stats'

export type View = {
  world: World
  mySide: Side
  waiting: boolean
  transport: 'p2p' | 'relay' | 'store'
  /** Media móvil de la ida y vuelta medida con hi/ho, en ms; null hasta la primera medida. */
  rttMs: number | null
}

export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }

const DT = 1 / TICK_HZ
const TICK_MS = 1000 / TICK_HZ
const MID = TABLE_H / 2
/** Si el bucle se retrasa, como mucho tantos pasos fijos por tick; el resto se descarta. */
const MAX_STEPS_PER_TICK = 5
/** Lo más que se adelanta un disco recibido en un traspaso (250 ms). */
const MAX_TAKEOVER_MS = MAX_STEPS_PER_TICK * 3 * TICK_MS
const SILENCE_MS = 3000
const HELLO_MS = 1000
/** "hi" extra tras ready(), para tener pronto la primera medida de latencia. */
const FIRST_HELLO_MS = 200
/** Ticks entre st (30/s en p2p, 15/s en el relé). El traspaso y los goles se mandan en el acto. */
const SEND_EVERY = { p2p: 2, relay: 4, store: 4 } as const
/** st finales que manda el anfitrión al acabar, antes de parar. */
const FINAL_SNAPS = 5
/** Diferencia de `seq` a partir de la cual un st «antiguo» se toma por un reinicio del rival. */
const SEQ_RESTART_GAP = 1_000_000
/** Un anfitrión recién arrancado adopta el marcador del invitado ('resume') solo durante este tiempo desde ready(). */
const RESUME_WINDOW_MS = 15_000
/** Media móvil de la ida y vuelta, y tope de la latencia que se compensa. */
const RTT_ALPHA = 0.2
const MAX_LATENCY_MS = 250
/** El disco del otro se dibuja corrigiendo el error poco a poco; si es mayor, de golpe. */
const SMOOTH = 0.25
/** Distancia de contacto disco-mazo (con un pequeño margen) para contar un golpe. */
const HIT_DIST = SUM_R + 1
const SNAP_ERR = 80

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

/** Goles del anfitrión vistos por el invitado y sin confirmar, guardados al recargar. */
function loadPending(k: string): { gseq: number; expect: number }[] {
  try {
    const v = JSON.parse(storageGet(k) ?? '[]') as unknown
    if (!Array.isArray(v)) return []
    const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0
    return v.filter((g) => g && typeof g === 'object' && ok(g.gseq) && ok(g.expect)).map((g) => ({ gseq: g.gseq as number, expect: g.expect as number }))
  } catch {
    return []
  }
}

const newEpoch = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36)
const other = (s: Side): Side => (s === 'host' ? 'guest' : 'host')
/** Disco parado en el centro de la mitad de `side`. */
const kickoffPuck = (side: Side): Body => ({ x: TABLE_W / 2, y: side === 'host' ? 0.75 * TABLE_H : 0.25 * TABLE_H, vx: 0, vy: 0 })

const defaultClock: Clock = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/**
 * Bucle del air hockey sin dibujo. Los dos lados simulan a TICK_HZ con pasos
 * fijos: cada uno mueve su mazo en local y el disco lo simula el lado en cuya
 * mitad está (el «dueño»), así los choques con un mazo los calcula siempre el
 * navegador de quien golpea. Al cruzar el centro, el dueño cede el disco con su
 * estado completo y el otro lo adelanta según la latencia medida. El que no es
 * dueño estima el disco a partir de lo último que le llegó.
 *
 * El anfitrión sigue siendo la autoridad del marcador, del final y de la
 * reanudación tras recargar. `opts.world` fija el mundo inicial (tests).
 *
 * Arranque: ningún lado manda nada hasta `ready()` (mesa dibujada), y cada uno
 * está en espera hasta el primer mensaje del otro. Así la pausa de salida
 * (START_PAUSE_MS) cuenta desde que los dos están listos.
 */
export function startAirHockey(
  session: MatchSession,
  /** null: el puntero que hay ya no vale (la mesa acaba de girar). */
  toWorld: (px: Vec) => Vec | null,
  onFrame: (v: View) => void,
  clock: Clock = defaultClock,
  opts?: { world?: World },
): { ready(): void; stop(): void } {
  const isHost = session.isHost
  const me: Side = isHost ? 'host' : 'guest'
  const rival = other(me)
  const net = session.net
  const transport = (): View['transport'] => net.transport?.() ?? 'p2p'
  /** Objetivo del puntero en el mundo; null antes del primer movimiento (el mazo se queda donde está). */
  const aim = (): Vec | null =>
    session.input.hasPointer?.() === false ? null : toWorld({ x: session.input.get('aimX'), y: session.input.get('aimY') })

  let stopped = false
  let finished = false
  /** La mesa propia ya está dibujada: hasta entonces no se manda nada. */
  let isReady = false
  let readyAt: number | null = null
  /** Último mensaje del rival; null mientras no ha llegado ninguno (el rival no está listo). */
  let lastHeard: number | null = null
  const cancels: (() => void)[] = []
  // Estadísticas locales: solo cuento los golpes que simulo yo (el disco es mío), así ni un
  // traspaso ni una recarga cuentan dos veces; tras recargar empiezan de cero.
  const stats = createAhStats(me)
  const touching: Record<Side, boolean> = { host: false, guest: false }
  const countHits = () => {
    const p = world.puck
    for (const side of ['host', 'guest'] as const) {
      const m = world.mallets[side]
      const dx = p.x - m.x
      const dy = p.y - m.y
      const d = Math.hypot(dx, dy)
      const near = d <= HIT_DIST
      // Golpe solo si el mazo avanza hacia el disco: un disco que rebota en un mazo parado no es suyo.
      const toward = d > 0 && (m.vx * dx + m.vy * dy) / d > HIT_MIN_SPEED
      if (near && !touching[side] && toward) stats.hit(side, Math.hypot(p.vx, p.vy))
      touching[side] = near
    }
  }

  // ---- mundo local ----
  let world: World = opts?.world ? structuredClone(opts.world) : initialWorld()
  /** Traspasos del disco y dueño tras el último. Al empezar, el disco es del anfitrión. */
  let hseq = 0
  let own: Side = 'host'
  /** Mayor `hseq` visto en el rival: si llega al de mi traspaso, ya lo tiene. */
  let rivalHseq = -1
  /** Traspaso que hice y el rival aún no ha confirmado: se repite en cada st, con su edad. */
  let handoff: { hseq: number; p: Body; rally: number; at: number } | null = null
  /** Si no soy dueño: dónde creo que está el disco. `corr`: corrección que aún se dibuja (en los dos casos). */
  let est: Body = { ...world.puck }
  let corr: Vec = { x: 0, y: 0 }
  /** Ya se ha dibujado algún fotograma: hasta entonces no hay salto que suavizar. */
  let drawn = false
  /** Última posición conocida del mazo rival (para chocar) y su historial (para dibujarlo). */
  let rivalAim: Vec | null = null
  const rivalTrack = createTrack()
  let lastSeq = -1
  // Empieza en la hora de pared: tras recargar, sigue por encima de lo que ya vio el rival
  // (se mandan como mucho unos 30 st/s, menos que 1000 ms/s).
  let seq = Date.now()
  let frames = 0
  let acc = 0
  let last = clock.now()

  // ---- latencia ----
  let rtt: number | null = null
  /** Primer "hi" de este arranque: un "ho" anterior es de otra vida de la página. */
  let firstHiAt: number | null = null
  const latencyMs = () => (rtt === null ? 0 : Math.min(MAX_LATENCY_MS, Math.max(0, rtt / 2)))

  // Pestaña oculta: no se manda nada (el rival ve «Esperando al rival…») y no se simula.
  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  let hidden = pageHidden()
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      const was = hidden
      hidden = pageHidden()
      // Si me voy siendo dueño, el disco se queda quieto también para el rival. Un traspaso
      // que llegue con la pestaña oculta se toma igual: el disco queda quieto hasta volver
      // y el rival, sin noticias, pasa a «Esperando al rival…» a los 3 s.
      if (hidden && !was && isReady && own === me) sendSt({ p: { ...world.puck, vx: 0, vy: 0 } }, true)
      if (!hidden && isReady) sendHi()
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

  const role = isHost ? hostRole() : guestRole()

  /** Manda mi estado. `force`: aunque la pestaña esté oculta (el aviso de que me voy). */
  function sendSt(over: Partial<StMsg> = {}, force = false) {
    if (!force && !active()) return
    const p = own === me ? world.puck : handoff?.p
    const age = own !== me && handoff ? clock.now() - handoff.at : undefined
    const rally = own === me ? world.rally : handoff?.rally
    send(
      stWire({
        seq: ++seq,
        m: { x: world.mallets[me].x, y: world.mallets[me].y },
        hseq,
        own,
        ...(p ? { p } : {}),
        ...(age !== undefined ? { age } : {}),
        ...(p && rally ? { rally } : {}),
        ...role.stExtra(),
        ...over,
      }),
    )
  }

  // ---- disco ----

  /** Lo que se dibuja pasa de `from` a `to`: el salto se arrastra en `corr` y se corrige poco a poco. */
  function carryCorrection(from: Vec, to: Vec) {
    corr = drawn ? { x: corr.x + from.x - to.x, y: corr.y + from.y - to.y } : { x: 0, y: 0 }
    if (Math.hypot(corr.x, corr.y) > SNAP_ERR) corr = { x: 0, y: 0 }
  }

  /**
   * Estimación sin ser dueño: bandas y fricción, y además MI mazo mientras el disco
   * esté en mi mitad (así lo dibujado rebota en él igual que hará al recibirlo).
   */
  function driftEstimate(b: Body, dtS: number): Body {
    let p = b
    let left = dtS
    while (left > 1e-9) {
      const d = Math.min(left, DT)
      left -= d
      p = drift(p, d, inRivalHalf(p) ? [] : [world.mallets[me]], world.rally)
    }
    return p
  }

  /** Disco del rival recibido: lo que creo que vale ahora, y el salto se dibuja poco a poco. */
  function setEstimate(p: Body, rally: number) {
    // El contador lo lleva el dueño: así los dos calculan el mismo nivel.
    world = { ...world, rally }
    const next = driftEstimate(p, latencyMs() / 1000)
    carryCorrection(est, next)
    est = next
  }

  const myTarget = (): Vec => {
    const a = aim()
    return a ? clampToHalf(me, a) : { x: world.mallets[me].x, y: world.mallets[me].y }
  }
  const targets = (): Record<Side, Vec> => {
    const r = rivalAim ?? { x: world.mallets[rival].x, y: world.mallets[rival].y }
    return me === 'host' ? { host: myTarget(), guest: r } : { host: r, guest: myTarget() }
  }

  const inRivalHalf = (p: Vec) => (me === 'host' ? p.y < MID : p.y > MID)

  /** Un paso fijo. Si soy dueño, del mundo entero; si no, solo los mazos, y el disco estimado sin mazos. */
  function stepOnce(t: Record<Side, Vec>) {
    if (own !== me) {
      const r = step({ ...world, pauseMs: Infinity }, t, DT).world
      world = { ...r, pauseMs: Math.max(0, world.pauseMs - DT * 1000) }
      est = driftEstimate(est, DT)
      return
    }
    const r = step(world, t, DT)
    if (r.goal) {
      touching.host = false
      touching.guest = false
      role.onOwnGoal(r.world, r.goal)
    } else {
      world = r.world
      if (world.pauseMs <= 0) countHits()
    }
    if (!world.over && own === me && inRivalHalf(world.puck)) handOff()
  }

  /** El disco ha cruzado a la mitad rival: se lo cedo con su estado completo. */
  function handOff() {
    hseq += 1
    own = rival
    const p = { ...world.puck }
    handoff = { hseq, p, rally: world.rally, at: clock.now() }
    // Lo dibujado sigue igual: la corrección pendiente se mantiene.
    est = { ...p }
    sendSt()
  }

  /**
   * Recibo el disco en un traspaso: lo adelanto lo que tardó en llegar (y lo que ya
   * llevaba repitiéndose), con los mazos quietos como obstáculo. Si al adelantarlo vuelve
   * a la mitad rival, el siguiente paso lo devuelve.
   *
   * El mazo rival se pone ya donde dice el último st: si se dejara donde iba, «repetiría»
   * contra el disco un acercamiento que el otro ya ha simulado y el golpe contaría dos veces.
   *
   * Un choque con MI mazo durante el adelanto solo desvía el disco: no cuenta golpe ni fuerza
   * la velocidad mínima. Ese tramo se reconstruye con mi mazo de ahora, no con el de entonces;
   * si sigo golpeando, el golpe lo cuenta el siguiente paso.
   */
  function takeOver(p: Body, rally: number, ageMs: number, shownBase: Vec) {
    // El disco llega a mi mitad por un traspaso: cuento un golpe del rival con la velocidad que trae.
    // No distingo si fue mi propio golpe rebotado en el fondo sin tocar el mazo rival; en ese caso cuenta igual.
    const speed = Math.hypot(p.vx, p.vy)
    if (speed > 0) stats.hit(rival, speed)
    touching.host = false
    touching.guest = false
    const ms = Math.min(MAX_TAKEOVER_MS, latencyMs() + ageMs)
    const at = rivalAim ?? world.mallets[rival]
    const m: Body = { x: at.x, y: at.y, vx: 0, vy: 0 }
    const mallets = { ...world.mallets, [rival]: m }
    const puck = drift(p, ms / 1000, [mallets.host, mallets.guest], rally)
    // Si el mazo rival sigue pegado al disco, ese golpe ya está contado.
    const contact = { host: false, guest: false, [rival]: Math.hypot(puck.x - m.x, puck.y - m.y) < SUM_R + CONTACT_GAP }
    touching[rival] = contact[rival]
    world = { ...world, puck, mallets, rally, contact, pauseMs: 0 }
    carryCorrection(shownBase, puck)
  }

  function onSt(msg: StMsg) {
    const now = clock.now()
    // Un seq mucho menor que el último es un rival reiniciado (otro reloj), no uno atrasado.
    if (msg.seq <= lastSeq && lastSeq - msg.seq <= SEQ_RESTART_GAP) return
    lastSeq = msg.seq
    rivalAim = clampToHalf(rival, msg.m)
    rivalTrack.push(rivalAim, now)
    if (msg.hseq > rivalHseq) rivalHseq = msg.hseq
    if (handoff && rivalHseq >= handoff.hseq) handoff = null
    if (msg.hseq > hseq) {
      // Gana el estado con mayor hseq.
      const wasOwner = own === me
      const shownBase = wasOwner ? { ...world.puck } : { ...est }
      hseq = msg.hseq
      own = msg.own
      handoff = null
      if (own === me) {
        // Antes de ready() es historial (acabo de recargar): ese disco ya es viejo.
        if (msg.p && isReady) takeOver(msg.p, msg.rally ?? 0, msg.age ?? 0, shownBase)
        else if (!wasOwner) {
          // Me toca sin un disco fiable (recargué, o el rival recargó tras cedérmelo):
          // saco desde mi mitad con la pausa de salida.
          world = { ...world, puck: kickoffPuck(me), rally: 0, pauseMs: START_PAUSE_MS }
          carryCorrection(shownBase, world.puck)
        }
      } else {
        if (wasOwner) est = shownBase
        if (msg.p) setEstimate(msg.p, msg.rally ?? 0)
      }
    } else if (msg.hseq === hseq && own === rival && msg.own === rival && msg.p) setEstimate(msg.p, msg.rally ?? 0)
  }

  // ---- bucle ----

  const cancelTick = clock.every(TICK_MS, () => {
    const now = clock.now()
    const elapsed = now - last
    last = now
    if (role.ended()) {
      role.whileEnded()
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
      const t = targets()
      for (let i = 0; i < n && !role.ended(); i++) stepOnce(t)
      if (!role.ended() && ++frames % SEND_EVERY[transport()] === 0) sendSt()
    }
    onFrame({ world: frameWorld(now), mySide: me, waiting: waiting(), transport: transport(), rttMs: rtt })
    role.afterFrame()
  })
  cancels.push(cancelTick)

  function frameWorld(now: number): World {
    drawn = true
    corr = { x: corr.x * (1 - SMOOTH), y: corr.y * (1 - SMOOTH) }
    const base = own === me ? world.puck : est
    const puck: Body = { ...base, x: base.x + corr.x, y: base.y + corr.y }
    const r = rivalTrack.sample(now, RIVAL_DELAY_MS[transport()]) ?? world.mallets[rival]
    const rivalMallet: Body = { x: r.x, y: r.y, vx: world.mallets[rival].vx, vy: world.mallets[rival].vy }
    const mine = { ...world.mallets[me] }
    return {
      ...world,
      puck,
      mallets: me === 'host' ? { host: mine, guest: rivalMallet } : { host: rivalMallet, guest: mine },
      ...role.shown(),
    }
  }

  cancels.push(
    net.onMessage((data, from) => {
      if (stopped || from !== 'opponent') return
      const msg = parseMsg(data)
      if (!msg) return
      const now = clock.now()
      lastHeard = now
      if (msg.t === 'hi') {
        if (active()) send({ t: 'ho', ts: msg.ts })
      } else if (msg.t === 'ho') {
        if (firstHiAt !== null && msg.ts >= firstHiAt && msg.ts <= now) {
          const s = now - msg.ts
          rtt = rtt === null ? s : rtt + RTT_ALPHA * (s - rtt)
        }
      }
      role.onMessage(msg)
    }),
  )
  cancels.push(
    clock.every(HELLO_MS, () => {
      if (active()) sendHi()
      role.onHello()
    }),
  )

  function hostRole() {
    // Recarga a mitad de partida: este arranque lleva su propio epoch. El invitado
    // lo nota y manda el marcador que veía ('resume').
    const epoch = newEpoch()
    // Marcador propio guardado en cada gol (de confianza) y marca de partida en curso.
    // El 'resume' del invitado solo se acepta si hubo partida (marca) pero se perdió
    // el marcador; en una partida nueva se ignora, para que no pueda inflarlo.
    const scoreKey = `ah-score:${session.matchId}`
    const liveKey = `ah-live:${session.matchId}`
    /** Último gol del invitado ya sumado: así un aviso repetido, o repetido tras recargar, no cuenta dos veces. */
    const guestGoalKey = `ah-gg:${session.matchId}`
    const saved = loadScore(scoreKey)
    if (saved) world = { ...world, score: saved }
    const resumeAllowed = !saved && storageGet(liveKey) !== null
    storageSet(liveKey, '1')
    const gg = Number(storageGet(guestGoalKey))
    let lastGuestGoal: number | null = storageGet(guestGoalKey) !== null && Number.isSafeInteger(gg) ? gg : null
    let scoredSinceStart = false
    let resumed = false
    let finalSnaps = 0

    /** Tras un gol: guarda el marcador o, si es el final, termina. */
    const afterGoal = () => {
      scoredSinceStart = true
      if (world.over) {
        storageRemove(scoreKey)
        storageRemove(liveKey)
        storageRemove(guestGoalKey)
        sendSt({}, true)
        finalSnaps = 1
        finishOnce(world)
      } else {
        storageSet(scoreKey, JSON.stringify(world.score))
        sendSt()
      }
    }

    /** Adopta el marcador del invitado si este mundo es recién nacido y el marcador es posible. */
    const resume = (score: World['score']) => {
      if (!resumeAllowed || resumed || scoredSinceStart || readyAt === null || clock.now() - readyAt >= RESUME_WINDOW_MS) return
      const max = winGoals() - 1
      const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= max
      if (!ok(score.host) || !ok(score.guest)) return
      resumed = true
      world = { ...world, score: { host: score.host, guest: score.guest } }
      if (own === me) world = { ...world, puck: initialWorld().puck, rally: 0, pauseMs: START_PAUSE_MS }
      sendSt()
    }

    return {
      stExtra: (): Partial<StMsg> => ({ epoch, score: world.score, pauseMs: world.pauseMs, over: world.over }),
      shown: (): Partial<World> => ({}),
      ended: () => world.over !== null,
      whileEnded() {
        sendSt({}, true)
        if (++finalSnaps >= FINAL_SNAPS) cancelTick()
      },
      afterFrame() {},
      /** El anfitrión es dueño y el disco entra en su portería: gol del invitado. */
      onOwnGoal(next: World) {
        world = next
        afterGoal()
      },
      // Tras el final, el último st se reenvía con cada latido y como respuesta
      // a cualquier mensaje del invitado, por si se perdieron los anteriores.
      onHello() {
        if (world.over) sendSt({}, true)
      },
      onMessage(msg: AhMsg) {
        if (world.over) {
          if (msg.t === 'st' || msg.t === 'hi') sendSt({}, true)
          return
        }
        if (msg.t === 'resume') return resume(msg.score)
        if (msg.t !== 'st') return
        const before = lastSeq
        onSt(msg)
        if (lastSeq === before) return // st atrasado
        // Gol del anfitrión visto por el invitado: se suma una sola vez.
        if (msg.g !== undefined && (lastGuestGoal === null || msg.g > lastGuestGoal)) {
          lastGuestGoal = msg.g
          storageSet(guestGoalKey, String(msg.g))
          world = { ...world, score: { ...world.score, host: world.score.host + 1 } }
          if (world.score.host >= winGoals()) world = { ...world, over: 'host' }
          afterGoal()
        }
      },
    }
  }

  function guestRole() {
    /** Epoch del anfitrión en curso y los ya sustituidos (un st tardío de uno viejo se ignora). */
    let epoch: string | null = null
    const oldEpochs = new Set<string>()
    /** Último marcador del anfitrión, para pedir al anfitrión recargado que lo conserve. */
    let lastScore: World['score'] | null = null
    /** 'resume' pendiente: se repite con cada latido hasta que el anfitrión lo refleje o pasen 15 s. */
    let resumeReq: { score: World['score']; at: number } | null = null
    const sendResume = () => {
      if (!resumeReq) return
      if (clock.now() - resumeReq.at >= RESUME_WINDOW_MS) resumeReq = null
      else send({ t: 'resume', score: resumeReq.score })
    }
    // Goles del anfitrión que he visto (en mi mitad) y su marcador aún no refleja.
    // `expect`: goles del anfitrión con los que queda confirmado. gseq empieza en la
    // hora de pared para que, tras recargar, no repita números ya vistos. Se guardan en
    // sessionStorage: si recargo antes de la confirmación, el aviso sigue (el anfitrión
    // no suma dos veces el mismo gseq).
    const pendingKey = `ah-pg:${session.matchId}`
    const pending = loadPending(pendingKey)
    let gseq = Math.max(Date.now(), ...pending.map((g) => g.gseq))
    const savePending = () => (pending.length ? storageSet(pendingKey, JSON.stringify(pending)) : storageRemove(pendingKey))
    /** Final recibido del anfitrión: se dibuja y luego se termina. */
    let over: Pick<World, 'over' | 'score'> | null = null

    return {
      stExtra: (): Partial<StMsg> => (pending.length ? { g: pending[0].gseq } : {}),
      // Mientras no lo confirme, el gol se ve ya en mi marcador.
      shown: (): Partial<World> =>
        over ? { score: { ...over.score }, over: over.over } : { score: { host: world.score.host + pending.length, guest: world.score.guest }, over: null },
      ended: () => over !== null,
      whileEnded() {},
      afterFrame() {
        if (over) finishOnce(over)
      },
      /** El invitado es dueño y el disco entra en su portería: gol del anfitrión, que lo suma el anfitrión. */
      onOwnGoal(next: World, scorer: Side) {
        // El marcador y el final los pone el anfitrión: me quedo con el disco recolocado y la pausa.
        world = { ...next, score: world.score, over: null }
        if (scorer === 'host') {
          pending.push({ gseq: ++gseq, expect: world.score.host + pending.length + 1 })
          savePending()
          sendSt()
        }
      },
      onHello() {
        if (active()) sendResume()
      },
      onMessage(msg: AhMsg) {
        if (msg.t !== 'st' || msg.epoch === undefined || !msg.score || msg.over === undefined) return
        if (oldEpochs.has(msg.epoch)) return
        if (msg.epoch !== epoch) {
          if (epoch !== null) {
            // El anfitrión ha recargado: sus seq son otros.
            oldEpochs.add(epoch)
            lastSeq = -1
            if (lastScore && lastScore.host + lastScore.guest > 0) {
              resumeReq = { score: lastScore, at: clock.now() }
              sendResume()
            }
          }
          epoch = msg.epoch
        }
        const before = lastSeq
        onSt(msg)
        if (lastSeq === before) return // st atrasado
        const score = msg.score
        if (resumeReq) {
          const r = resumeReq.score
          // Adoptado, o el mundo nuevo ya tiene goles propios (no lo adoptará).
          if ((score.host === r.host && score.guest === r.guest) || score.host + score.guest > 0) resumeReq = null
        }
        if (!resumeReq) lastScore = { ...score }
        world = { ...world, score: { ...score } }
        const n = pending.length
        while (pending.length && score.host >= pending[0].expect) pending.shift()
        if (msg.over && !over) {
          over = { over: msg.over, score: { ...score } }
          pending.length = 0
        }
        if (pending.length !== n) savePending()
      },
    }
  }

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
      stopped = true
      for (const c of cancels.splice(0)) c()
    },
  }
}
