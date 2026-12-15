import type { GameModule, InputSource, MatchResult, MatchSession, NetChannel, PlayerInfo } from '../core/contracts'

type Side = 'host' | 'guest'
type Listener = (data: unknown, from: 'me' | 'opponent') => void

export type LocalPair = {
  host: MatchSession
  guest: MatchSession
  /** Envía un mensaje como si lo mandara ese lado (para tests y pruebas). */
  inject(side: Side, data: unknown): void
}

export type LocalSessionOptions = {
  hostName?: string
  guestName?: string
  options?: Record<string, string>
  onFinish?: (side: Side, result: MatchResult) => void
  /** Entrega síncrona (tests). Por defecto, en una microtarea como una red real. */
  sync?: boolean
}

const stubInput = (): InputSource => ({ get: () => 0, destroy() {} })

/**
 * Par de MatchSession en el mismo navegador que comparten un canal en memoria
 * con la misma semántica que el canal real: onMessage reproduce de forma
 * síncrona todo lo ya entregado y luego entrega lo nuevo una sola vez.
 */
export function createLocalSession(game: GameModule, opts: LocalSessionOptions = {}): LocalPair {
  const log: { data: unknown; sender: Side }[] = []
  const listeners: Record<Side, Set<Listener>> = { host: new Set(), guest: new Set() }
  const closed: Record<Side, boolean> = { host: false, guest: false }
  const defaults = Object.fromEntries((game.options ?? []).map((o) => [o.key, o.choices[0]?.value ?? '']))
  const options = { ...defaults, ...opts.options }

  const call = (cb: Listener, data: unknown, from: 'me' | 'opponent') => {
    try {
      cb(data, from)
    } catch (e) {
      console.error('canal local: error en un oyente', e)
    }
  }

  function deliver(data: unknown, sender: Side) {
    const copy = structuredClone(data)
    log.push({ data: copy, sender })
    for (const side of ['host', 'guest'] as const) {
      if (closed[side]) continue
      for (const cb of [...listeners[side]]) call(cb, copy, side === sender ? 'me' : 'opponent')
    }
  }

  function send(data: unknown, sender: Side) {
    if (opts.sync) deliver(data, sender)
    else queueMicrotask(() => deliver(data, sender))
  }

  function channel(side: Side): NetChannel {
    return {
      send(data) {
        if (!closed[side]) send(data, side)
      },
      onMessage(cb) {
        for (const m of [...log]) call(cb, m.data, m.sender === side ? 'me' : 'opponent')
        listeners[side].add(cb)
        return () => listeners[side].delete(cb)
      },
      async history() {
        return log.map((m) => m.data)
      },
      close() {
        closed[side] = true
        listeners[side].clear()
      },
    }
  }

  const player = (uid: string, name: string): PlayerInfo => ({ uid, name, avatar: null, elo: 1200 })
  const hostP = player('local-host', opts.hostName ?? 'Anfitrión')
  const guestP = player('local-guest', opts.guestName ?? 'Invitado')

  function session(side: Side): MatchSession {
    let finished = false
    return {
      matchId: `local-${game.id}`,
      me: side === 'host' ? hostP : guestP,
      opponent: side === 'host' ? guestP : hostP,
      isHost: side === 'host',
      options,
      net: channel(side),
      input: stubInput(),
      finish(result) {
        if (finished) return
        finished = true
        opts.onFinish?.(side, result)
      },
    }
  }

  return { host: session('host'), guest: session('guest'), inject: (side, data) => send(data, side) }
}
