import { onChildAdded, onValue, push, ref, remove, set } from 'firebase/database'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'
import { RTC_ROOT } from './rtdb-relay'

const MAX_OPP_ICE = 200

export const STUN_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]

/** Servidor TURN de Metered (región Europa oeste). Puertos 80/443 y TCP para redes que bloquean UDP. */
const TURN_HOST = 'eu-west.relay.metered.ca'

type TurnEnv = { VITE_TURN_USERNAME?: string; VITE_TURN_CREDENTIAL?: string }

/**
 * Servidores ICE: STUN siempre y, si el build trae credenciales (secretos de GitHub
 * TURN_USERNAME / TURN_PASSWORD), también el TURN, que hace de puente cuando la
 * conexión directa entre los dos navegadores no es posible.
 */
export function iceServers(env: TurnEnv = import.meta.env as TurnEnv): RTCIceServer[] {
  const username = env.VITE_TURN_USERNAME?.trim()
  const credential = env.VITE_TURN_CREDENTIAL?.trim()
  if (!username || !credential) return STUN_SERVERS
  return [
    ...STUN_SERVERS,
    {
      urls: [
        `turn:${TURN_HOST}:80`,
        `turn:${TURN_HOST}:80?transport=tcp`,
        `turn:${TURN_HOST}:443`,
        `turns:${TURN_HOST}:443?transport=tcp`,
      ],
      username,
      credential,
    },
  ]
}

export type PeerLink = {
  isOpen(): boolean
  onOpen(cb: () => void): () => void
  send(data: unknown): void
  onMessage(cb: (data: unknown) => void): () => void
  /** Se dispara si un canal que estuvo abierto se cae (no por nuestro propio close()). */
  onClose(cb: () => void): () => void
  /** Ruta del canal abierto: 'turn' si pasa por el servidor TURN; null mientras no se sabe. */
  route(): 'direct' | 'turn' | null
  close(): void
}

type WebRtcParams = {
  matchId: string
  myUid: string
  oppUid: string
  isHost: boolean
  fb?: FirebaseHandles
  makePeer?: (cfg: RTCConfiguration) => RTCPeerConnection
  /** Servidores ICE; por defecto iceServers(). */
  ice?: RTCIceServer[]
}

/** Lee de las estadísticas del peer si el par de candidatos elegido usa un relé TURN. */
export async function detectRoute(pc: RTCPeerConnection): Promise<'direct' | 'turn' | null> {
  if (typeof pc.getStats !== 'function') return null
  const stats = await pc.getStats()
  const byId = new Map<string, Record<string, unknown>>()
  stats.forEach((r: Record<string, unknown>) => byId.set(r.id as string, r))
  let pair: Record<string, unknown> | undefined
  for (const r of byId.values()) {
    if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') pair = byId.get(r.selectedCandidatePairId)
  }
  if (!pair) {
    for (const r of byId.values()) {
      if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) pair = r
    }
  }
  if (!pair) return null
  const local = byId.get(pair.localCandidateId as string)
  const remote = byId.get(pair.remoteCandidateId as string)
  if (!local && !remote) return null
  return local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'turn' : 'direct'
}

/**
 * Señalización por RTDB (rtc/{matchId}/{uid}/{offer|answer|ice}).
 *
 * Contra los restos de una carga anterior cada negociación lleva un `sid`
 * aleatorio que elige el anfitrión al crear su oferta:
 *   offer  = JSON {sid, sdp}   (descripción completa serializada)
 *   answer = JSON {sid, sdp}   (el invitado copia el sid de la oferta que contesta)
 *   ice/$k = JSON {sid, c}     (cada lado etiqueta sus candidatos con el sid vigente)
 * Quien recibe descarta todo lo que no case con su sid vigente. Además cada
 * lado borra al arrancar sus propios offer/answer/ice. Si el anfitrión
 * recarga y publica una oferta nueva (otro sid), el invitado cierra el peer
 * anterior y contesta la nueva.
 */
export function createWebRtc(p: WebRtcParams): PeerLink {
  const fb = p.fb ?? getDefaultFirebase()
  const makePeer = p.makePeer ?? ((cfg: RTCConfiguration) => new RTCPeerConnection(cfg))
  const base = `${RTC_ROOT}/${p.matchId}`
  const my = (k: string) => ref(fb.rtdb, `${base}/${p.myUid}/${k}`)
  const opp = (k: string) => ref(fb.rtdb, `${base}/${p.oppUid}/${k}`)

  const openCbs = new Set<() => void>()
  const closeCbs = new Set<() => void>()
  const msgCbs = new Set<(data: unknown) => void>()
  const unsubs: (() => void)[] = []
  let closed = false
  let open = false
  let wasOpen = false // el peer vigente llegó a abrirse
  let route: 'direct' | 'turn' | null = null
  const ice = p.ice ?? iceServers()

  // Estado de la negociación vigente.
  let pc: RTCPeerConnection | null = null
  let channel: RTCDataChannel | null = null
  let sid: string | null = null
  let remoteSet = false
  let gen = 0 // se incrementa en cada peer nuevo; los callbacks de peers viejos se ignoran
  // Candidatos del rival ya recibidos, por si llegan antes que su oferta.
  const oppIce: { sid: string; c: RTCIceCandidateInit }[] = []

  const warn = (msg: string) => (e: unknown) => console.error(`webrtc: ${msg}`, e)
  const parse = (raw: unknown): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(raw as string)
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  const teardownPeer = (): void => {
    gen++
    if (channel) {
      channel.onopen = channel.onclose = channel.onmessage = null
      try {
        channel.close()
      } catch {
        /* ya cerrado */
      }
    }
    if (pc) {
      pc.onicecandidate = null
      pc.ondatachannel = null
      pc.onconnectionstatechange = null
      try {
        pc.close()
      } catch {
        /* ya cerrado */
      }
    }
    channel = null
    pc = null
    open = false
    remoteSet = false
    wasOpen = false
    route = null
  }

  const newPeer = (newSid: string): RTCPeerConnection => {
    teardownPeer()
    sid = newSid
    const mine = gen
    const conn = makePeer({ iceServers: ice })
    pc = conn
    conn.onicecandidate = (ev) => {
      if (closed || mine !== gen || !ev.candidate) return
      const c = typeof ev.candidate.toJSON === 'function' ? ev.candidate.toJSON() : ev.candidate
      void Promise.resolve(push(my('ice'), JSON.stringify({ sid: newSid, c }))).catch(warn('no se pudo publicar ICE'))
    }
    conn.onconnectionstatechange = () => {
      if (conn.connectionState === 'failed' || conn.connectionState === 'closed') notifyClose(mine)
    }
    return conn
  }

  const fire = (cbs: Set<() => void>, what: string): void => {
    for (const cb of [...cbs]) {
      try {
        cb()
      } catch (e) {
        console.error(`webrtc: error en un oyente de ${what}`, e)
      }
    }
  }

  const notifyClose = (mine: number): void => {
    if (closed || mine !== gen || !wasOpen) return
    wasOpen = false
    open = false
    fire(closeCbs, 'cierre')
  }

  const attachChannel = (dc: RTCDataChannel): void => {
    const mine = gen
    channel = dc
    dc.onopen = () => {
      if (closed || mine !== gen) return
      open = true
      wasOpen = true
      const conn = pc
      if (conn) {
        void detectRoute(conn)
          .then((r) => {
            if (!closed && mine === gen) route = r
          })
          .catch(() => {})
      }
      fire(openCbs, 'apertura')
    }
    dc.onclose = () => notifyClose(mine)
    dc.onmessage = (ev) => {
      if (closed || mine !== gen) return
      let data: unknown
      try {
        data = JSON.parse(ev.data as string)
      } catch (e) {
        console.error('webrtc: mensaje corrupto ignorado', e)
        return
      }
      for (const cb of [...msgCbs]) {
        try {
          cb(data)
        } catch (e) {
          console.error('webrtc: error en un oyente', e)
        }
      }
    }
    if (dc.readyState === 'open') dc.onopen(new Event('open'))
  }

  const flushIce = async (): Promise<void> => {
    const conn = pc
    if (!conn || !remoteSet) return
    const mine = gen
    // Se consumen los de la negociación vigente; los de otro sid se conservan por si su oferta aún no llegó.
    const batch = oppIce.filter((i) => i.sid === sid).map((i) => i.c)
    const rest = oppIce.filter((i) => i.sid !== sid)
    oppIce.length = 0
    oppIce.push(...rest)
    for (const c of batch) {
      try {
        await conn.addIceCandidate(c)
      } catch (e) {
        if (!closed && mine === gen) console.error('webrtc: candidato ICE rechazado', e)
      }
    }
  }

  // Candidatos del rival: se guardan todos (pueden llegar antes que su oferta) y solo
  // se aplican los del sid vigente cuando hay descripción remota (flushIce).
  const onOppIce = (raw: unknown): void => {
    if (closed) return
    const v = parse(raw)
    if (!v || typeof v.sid !== 'string' || !v.c) return
    if (oppIce.length >= MAX_OPP_ICE) oppIce.shift()
    oppIce.push({ sid: v.sid, c: v.c as RTCIceCandidateInit })
    void flushIce()
  }

  // Limpieza de restos propios de otra carga y escucha de los candidatos del rival.
  void remove(my('offer')).catch(warn('no se pudo limpiar offer'))
  void remove(my('answer')).catch(warn('no se pudo limpiar answer'))
  void remove(my('ice')).catch(warn('no se pudo limpiar ice'))
  unsubs.push(
    onChildAdded(
      opp('ice'),
      (snap) => onOppIce(snap.val()),
      (err) => console.warn('webrtc: escucha ICE cortada', (err as { code?: string })?.code ?? err),
    ),
  )

  if (p.isHost) {
    let answered = false
    const negotiate = (): void => {
      const mySid = Math.random().toString(36).slice(2) + Date.now().toString(36)
      const conn = newPeer(mySid)
      const mine = gen
      answered = false
      attachChannel(conn.createDataChannel('game', { ordered: true }))
      void (async () => {
        try {
          const offer = await conn.createOffer()
          await conn.setLocalDescription(offer)
          if (closed || mine !== gen) return
          await set(my('offer'), JSON.stringify({ sid: mySid, sdp: offer }))
        } catch (e) {
          if (!closed && mine === gen) console.error('webrtc: no se pudo publicar la oferta', e)
        }
      })()
    }
    negotiate()
    unsubs.push(
      onValue(
        opp('answer'),
        (snap) => {
          if (closed) return
          if (!snap.exists()) {
            // El invitado recargó (borró su answer): oferta nueva con otro sid.
            if (answered) {
              void remove(my('ice')).catch(warn('no se pudo limpiar ice'))
              negotiate()
            }
            return
          }
          if (answered) return
          const v = parse(snap.val())
          if (!v || v.sid !== sid || !v.sdp) return // respuesta de otra negociación
          answered = true
          const conn = pc!
          const mine = gen
          void (async () => {
            try {
              await conn.setRemoteDescription(v.sdp as RTCSessionDescriptionInit)
              if (closed || mine !== gen) return
              remoteSet = true
              await flushIce()
            } catch (e) {
              if (!closed) console.error('webrtc: respuesta rechazada', e)
            }
          })()
        },
        (err) => console.warn('webrtc: escucha de answer cortada', (err as { code?: string })?.code ?? err),
      ),
    )
  } else {
    unsubs.push(
      onValue(
        opp('offer'),
        (snap) => {
          if (closed || !snap.exists()) return
          const v = parse(snap.val())
          if (!v || typeof v.sid !== 'string' || !v.sdp) return
          if (v.sid === sid) return // la misma oferta ya vigente
          const offerSid = v.sid
          const conn = newPeer(offerSid) // cierra el peer anterior (renegociación)
          const mine = gen
          conn.ondatachannel = (ev) => {
            if (!closed && mine === gen) attachChannel(ev.channel)
          }
          void remove(my('ice')).catch(warn('no se pudo limpiar ice'))
          void (async () => {
            try {
              await conn.setRemoteDescription(v.sdp as RTCSessionDescriptionInit)
              if (closed || mine !== gen) return
              remoteSet = true
              const answer = await conn.createAnswer()
              await conn.setLocalDescription(answer)
              if (closed || mine !== gen) return // llegó una oferta más nueva: esta no se contesta
              await set(my('answer'), JSON.stringify({ sid: offerSid, sdp: answer }))
              await flushIce()
            } catch (e) {
              if (!closed && mine === gen) console.error('webrtc: no se pudo contestar la oferta', e)
            }
          })()
        },
        (err) => console.warn('webrtc: escucha de offer cortada', (err as { code?: string })?.code ?? err),
      ),
    )
  }

  return {
    isOpen: () => open && !closed,
    onOpen(cb) {
      openCbs.add(cb)
      return () => openCbs.delete(cb)
    },
    send(data) {
      if (closed || !open || !channel || channel.readyState !== 'open') return
      channel.send(JSON.stringify(data))
    },
    onClose(cb) {
      closeCbs.add(cb)
      return () => closeCbs.delete(cb)
    },
    onMessage(cb) {
      msgCbs.add(cb)
      return () => msgCbs.delete(cb)
    },
    route: () => (open && !closed ? route : null),
    close() {
      if (closed) return
      closed = true
      for (const u of unsubs) u()
      unsubs.length = 0
      teardownPeer()
      openCbs.clear()
      closeCbs.clear()
      msgCbs.clear()
      oppIce.length = 0
    },
  }
}
