import { START_PAUSE_MS, matchMs } from './config'
import type { Body, Side, World } from './physics'
import type { FsMsg, ResumeMsg, StMsg } from './protocol'
import { loadMatchState, loadPending, storageGet, storageRemove, storageSet, type MatchState } from './store'

/** st finales que manda el anfitrión al acabar, antes de parar. */
const FINAL_SNAPS = 5
/** Un anfitrión recién arrancado adopta el estado del invitado ('resume') solo durante este tiempo desde ready(). */
const RESUME_WINDOW_MS = 15_000

/** Lo que un rol necesita del controlador. */
export type RoleContext = {
  me: Side
  matchId: string
  now(): number
  readyAt(): number | null
  active(): boolean
  getWorld(): World
  setWorld(w: World): void
  /** Soy el dueño del balón. */
  isOwner(): boolean
  /** hseq del último saque tras un gol, y hseq actual. */
  lastKo(): number
  hseq(): number
  kickoffBall(side: Side): Body
  sendSt(over?: Partial<StMsg>, force?: boolean): void
  send(data: unknown): void
  finishOnce(w: Pick<World, 'over' | 'score'>): void
  seedPresses(): void
  /** El rival ha recargado: sus seq son otros. */
  resetSeq(): void
  stopTick(): void
}

/** Marcador, reloj y final: el anfitrión es su autoridad y el invitado los refleja. */
export type Role = {
  stExtra(): Partial<StMsg>
  /** Lo que se dibuja en lugar de lo del mundo local (marcador, reloj, final). */
  shown(): Partial<World>
  ended(): boolean
  whileEnded(): void
  afterSteps(): void
  afterFrame(): void
  /** Gol detectado aquí (siendo dueño del balón); el mundo ya está recolocado para el saque. */
  onOwnGoal(scorer: Side): void
  onHello(): void
  /** `onSt` aplica la parte común de un st y dice si era nuevo. */
  onMessage(msg: FsMsg, onSt: (m: StMsg) => boolean): void
  onStop(): void
}

const newEpoch = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36)
const sameScore = (a: World['score'], b: World['score']) => a.host === b.host && a.guest === b.guest

export function createHostRole(ctx: RoleContext): Role {
  // Recarga a mitad de partida: este arranque lleva su propio epoch. El invitado lo nota y
  // manda el marcador y el reloj que veía ('resume').
  const epoch = newEpoch()
  // Estado propio guardado (marcador y reloj, de confianza) y marca de partida en curso. El
  // 'resume' del invitado solo se acepta si hubo partida (marca) pero se perdió el estado; en
  // una partida nueva se ignora, para que no pueda inflar ni el marcador ni el tiempo.
  const stateKey = `fs-score:${ctx.matchId}`
  const liveKey = `fs-live:${ctx.matchId}`
  /** Último gol del invitado ya sumado: un aviso repetido, o repetido tras recargar, no cuenta dos veces. */
  const guestGoalKey = `fs-gg:${ctx.matchId}`
  const saved = loadMatchState(stateKey)
  if (saved) ctx.setWorld({ ...ctx.getWorld(), score: { ...saved.score }, clockMs: saved.clockMs, golden: saved.golden })
  const resumeAllowed = !saved && storageGet(liveKey) !== null
  storageSet(liveKey, '1')
  const gg = Number(storageGet(guestGoalKey))
  let lastGuestGoal: number | null = storageGet(guestGoalKey) !== null && Number.isSafeInteger(gg) ? gg : null
  /** Saque del último gol del invitado sumado: como mucho un gol suyo por saque (no puede inflar el marcador). */
  const guestGoalKoKey = `fs-ggk:${ctx.matchId}`
  const ggk = Number(storageGet(guestGoalKoKey))
  let lastGuestGoalKo = Number.isSafeInteger(ggk) ? ggk : 0
  let scoredSinceStart = false
  let resumed = false
  let finalSnaps = 0
  let done = false

  const w = () => ctx.getWorld()
  const save = () => {
    const cur = w()
    if (cur.over) return
    const clockMs = Math.min(matchMs(), Math.max(0, Math.round(cur.clockMs)))
    storageSet(stateKey, JSON.stringify({ score: cur.score, clockMs, golden: cur.golden && clockMs === 0 }))
  }
  /** Fin de partida: borra las claves, manda el st final y termina. */
  const end = () => {
    if (done || !w().over) return
    done = true
    storageRemove(stateKey)
    storageRemove(liveKey)
    storageRemove(guestGoalKey)
    storageRemove(guestGoalKoKey)
    ctx.sendSt({}, true)
    finalSnaps = 1
    ctx.finishOnce(w())
  }

  /** Adopta el estado del invitado si este mundo es recién nacido y el estado es posible. */
  const resume = (m: ResumeMsg) => {
    const readyAt = ctx.readyAt()
    if (!resumeAllowed || resumed || scoredSinceStart || readyAt === null || ctx.now() - readyAt >= RESUME_WINDOW_MS) return
    // No puede darse más tiempo del que queda.
    if (m.clockMs > w().clockMs) return
    resumed = true
    let next: World = { ...w(), score: { ...m.score }, clockMs: m.clockMs, golden: m.golden, ballHist: [] }
    if (ctx.isOwner()) next = { ...next, owner: null, ball: ctx.kickoffBall(ctx.me), pauseMs: START_PAUSE_MS }
    ctx.setWorld(next)
    ctx.seedPresses()
    save()
    ctx.sendSt()
  }

  return {
    stExtra: () => {
      const cur = w()
      return { epoch, score: cur.score, clock: cur.clockMs, golden: cur.golden, pause: cur.pauseMs, over: cur.over }
    },
    shown: () => ({}),
    ended: () => w().over !== null,
    whileEnded() {
      ctx.sendSt({}, true)
      if (++finalSnaps >= FINAL_SNAPS) ctx.stopTick()
    },
    // El final puede llegar por un gol o porque el reloj llega a 0 sin empate.
    afterSteps: end,
    afterFrame() {},
    onOwnGoal() {
      // `step` ya sumó el gol (y, con gol de oro, puso el final).
      scoredSinceStart = true
      save()
    },
    // Guarda el reloj cada segundo; tras el final, reenvía el último st.
    onHello() {
      if (w().over) ctx.sendSt({}, true)
      else save()
    },
    onMessage(msg, onSt) {
      if (w().over) {
        if (msg.t === 'st' || msg.t === 'hi') ctx.sendSt({}, true)
        return
      }
      if (msg.t === 'resume') return resume(msg)
      if (msg.t !== 'st' || !onSt(msg)) return
      // Gol visto por el invitado (siendo dueño del balón): se suma una sola vez, y como mucho
      // uno por saque: el gol trae el hseq del saque que lo siguió, que ha de ser nuevo y no ir
      // más allá del siguiente cambio de dueño (+1: tras recargar, el invitado puede no tenerlo).
      const g = msg.g
      const koOk = g !== undefined && g.ko > lastGuestGoalKo && g.ko <= Math.max(msg.hseq, ctx.hseq()) + 1
      if (g && koOk && (lastGuestGoal === null || g.n > lastGuestGoal)) {
        lastGuestGoal = g.n
        lastGuestGoalKo = g.ko
        storageSet(guestGoalKey, String(g.n))
        storageSet(guestGoalKoKey, String(g.ko))
        const cur = w()
        let next: World = { ...cur, score: { ...cur.score, [g.by]: cur.score[g.by] + 1 } }
        if (next.golden) next = { ...next, over: g.by }
        ctx.setWorld(next)
        scoredSinceStart = true
        save()
        ctx.sendSt()
        end()
      }
    },
    onStop: save,
  }
}

export function createGuestRole(ctx: RoleContext): Role {
  const w0 = ctx.getWorld()
  /** Último estado del anfitrión (lo que se dibuja). */
  let host: MatchState = { score: { ...w0.score }, clockMs: w0.clockMs, golden: w0.golden }
  // El reloj y el final no los decide el invitado: su mundo local nunca llega a 0 ni termina.
  ctx.setWorld({ ...w0, clockMs: Infinity, golden: false, over: null })

  /** Epoch del anfitrión en curso y los ya sustituidos (un st tardío de uno viejo se ignora). */
  let epoch: string | null = null
  const oldEpochs = new Set<string>()
  /** Último estado del anfitrión, para pedir al anfitrión recargado que lo conserve. */
  let lastState: MatchState | null = null
  /** 'resume' pendiente: se repite con cada latido hasta que el anfitrión lo refleje o pasen 15 s. */
  let resumeReq: { st: MatchState; at: number } | null = null
  const sendResume = () => {
    if (!resumeReq) return
    if (ctx.now() - resumeReq.at >= RESUME_WINDOW_MS) resumeReq = null
    else ctx.send({ t: 'resume', score: resumeReq.st.score, clockMs: resumeReq.st.clockMs, golden: resumeReq.st.golden })
  }
  // Goles que he visto siendo dueño y el marcador del anfitrión aún no refleja. `n` empieza en
  // la hora de pared para que, tras recargar, no repita números ya vistos. Se guardan en
  // sessionStorage: si recargo antes de la confirmación, el aviso sigue.
  const pendingKey = `fs-pg:${ctx.matchId}`
  const pending = loadPending(pendingKey)
  let gseq = Math.max(Date.now(), ...pending.map((g) => g.n))
  const savePending = () => (pending.length ? storageSet(pendingKey, JSON.stringify(pending)) : storageRemove(pendingKey))
  const pendingFor = (s: Side) => pending.filter((g) => g.by === s).length
  /** Final recibido del anfitrión: se dibuja y luego se termina. */
  let over: Pick<World, 'over' | 'score'> | null = null

  return {
    stExtra: () => (pending.length ? { g: { n: pending[0].n, by: pending[0].by, ko: pending[0].ko } } : {}),
    // Mientras no lo confirme, el gol se ve ya en mi marcador.
    shown: () =>
      over
        ? { score: { ...over.score }, over: over.over, clockMs: host.clockMs, golden: host.golden }
        : {
            score: { host: host.score.host + pendingFor('host'), guest: host.score.guest + pendingFor('guest') },
            clockMs: host.clockMs,
            golden: host.golden,
            over: null,
          },
    ended: () => over !== null,
    whileEnded() {},
    afterSteps() {},
    afterFrame() {
      if (over) ctx.finishOnce(over)
    },
    onOwnGoal(scorer) {
      // El marcador lo pone el anfitrión: el mundo local se queda con el suyo.
      ctx.setWorld({ ...ctx.getWorld(), score: { ...host.score }, over: null })
      pending.push({ n: ++gseq, by: scorer, expect: host.score[scorer] + pendingFor(scorer) + 1, ko: ctx.lastKo() })
      savePending()
    },
    onHello() {
      if (ctx.active()) sendResume()
    },
    onMessage(msg, onSt) {
      if (msg.t !== 'st' || msg.epoch === undefined || !msg.score || msg.clock === undefined || msg.golden === undefined || msg.over === undefined) {
        return
      }
      if (oldEpochs.has(msg.epoch)) return
      if (msg.epoch !== epoch) {
        if (epoch !== null) {
          // El anfitrión ha recargado.
          oldEpochs.add(epoch)
          ctx.resetSeq()
          if (lastState && (lastState.score.host + lastState.score.guest > 0 || lastState.clockMs < matchMs())) {
            resumeReq = { st: lastState, at: ctx.now() }
            sendResume()
          }
        }
        epoch = msg.epoch
      }
      if (!onSt(msg)) return
      const st: MatchState = { score: { ...msg.score }, clockMs: msg.clock, golden: msg.golden }
      if (resumeReq) {
        const r = resumeReq.st
        // Adoptado, o el mundo nuevo ya tiene goles propios (no lo adoptará).
        const same = sameScore(st.score, r.score)
        if ((same && st.clockMs <= r.clockMs) || (!same && st.score.host + st.score.guest > 0)) resumeReq = null
      }
      if (!resumeReq) lastState = st
      host = st
      ctx.setWorld({ ...ctx.getWorld(), score: { ...st.score } })
      const n = pending.length
      while (pending.length && st.score[pending[0].by] >= pending[0].expect) pending.shift()
      if (msg.over && !over) {
        over = { over: msg.over, score: { ...st.score } }
        pending.length = 0
      }
      if (pending.length !== n) savePending()
    },
    onStop() {},
  }
}
