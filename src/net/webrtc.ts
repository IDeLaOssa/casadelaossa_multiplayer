import { onChildAdded, onValue, push, ref, remove, set } from 'firebase/database'
import { getDefaultFirebase, type FirebaseHandles } from '../core/firebase'
import { RTC_ROOT } from './rtdb-relay'

export const STUN_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]

export type PeerLink = {
  isOpen(): boolean
  onOpen(cb: () => void): () => void
  send(data: unknown): void
  onMessage(cb: (data: unknown) => void): () => void
  close(): void
}

type WebRtcParams = {
  matchId: string
  myUid: string
  oppUid: string
  isHost: boolean
  fb?: FirebaseHandles
  makePeer?: (cfg: RTCConfiguration) => RTCPeerConnection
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
  const msgCbs = new Set<(data: unknown) => void>()
  const unsubs: (() => void)[] = []
  let closed = false
  let open = false

  // Estado de la negociación vigente.
  let pc: RTCPeerConnection | null = null
  let channel: RTCDataChannel | null = null
  let sid: string | null = null
  let remoteSet = false
  let pendingIce: RTCIceCandidateInit[] = []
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
    pendingIce = []
  }

  const newPeer = (newSid: string): RTCPeerConnection => {
    teardownPeer()
    sid = newSid
    const mine = gen
    const conn = makePeer({ iceServers: STUN_SERVERS })
    pc = conn
    conn.onicecandidate = (ev) => {
      if (closed || mine !== gen || !ev.candidate) return
      const c = typeof ev.candidate.toJSON === 'function' ? ev.candidate.toJSON() : ev.candidate
      void Promise.resolve(push(my('ice'), JSON.stringify({ sid: newSid, c }))).catch(warn('no se pudo publicar ICE'))
    }
    return conn
  }

  const attachChannel = (dc: RTCDataChannel): void => {
    const mine = gen
    channel = dc
    dc.onopen = () => {
      if (closed || mine !== gen) return
      open = true
      for (const cb of [...openCbs]) {
        try {
          cb()
        } catch (e) {
          console.error('webrtc: error en un oyente de apertura', e)
        }
      }
    }
    dc.onclose = () => {
      if (mine === gen) open = false
    }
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
  }

  const flushIce = async (): Promise<void> => {
    const conn = pc
    if (!conn || !remoteSet) return
    const mine = gen
    // Se consumen los de la negociación vigente; los de otro sid se conservan por si su oferta aún no llegó.
    const rest = oppIce.filter((i) => i.sid !== sid)
    pendingIce.push(...oppIce.filter((i) => i.sid === sid).map((i) => i.c))
    oppIce.length = 0
    oppIce.push(...rest)
    const batch = pendingIce
    pendingIce = []
    for (const c of batch) {
      try {
        await conn.addIceCandidate(c)
      } catch (e) {
        if (!closed && mine === gen) console.error('webrtc: candidato ICE rechazado', e)
      }
    }
  }

  // Candidatos del rival: se descartan los de otro sid y se encolan hasta tener descripción remota.
  const onOppIce = (raw: unknown): void => {
    if (closed) return
    const v = parse(raw)
    if (!v || typeof v.sid !== 'string' || !v.c) return
    if (sid !== null && v.sid !== sid) return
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
    const mySid = Math.random().toString(36).slice(2) + Date.now().toString(36)
    const conn = newPeer(mySid)
    const mine = gen
    let answered = false
    attachChannel(conn.createDataChannel('game', { ordered: true }))
    void (async () => {
      try {
        const offer = await conn.createOffer()
        await conn.setLocalDescription(offer)
        if (closed || mine !== gen) return
        await set(my('offer'), JSON.stringify({ sid: mySid, sdp: offer }))
      } catch (e) {
        if (!closed) console.error('webrtc: no se pudo publicar la oferta', e)
      }
    })()
    unsubs.push(
      onValue(
        opp('answer'),
        (snap) => {
          if (closed || answered || mine !== gen || !snap.exists()) return
          const v = parse(snap.val())
          if (!v || v.sid !== mySid || !v.sdp) return // respuesta de otra negociación
          answered = true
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
    onMessage(cb) {
      msgCbs.add(cb)
      return () => msgCbs.delete(cb)
    },
    close() {
      if (closed) return
      closed = true
      for (const u of unsubs) u()
      unsubs.length = 0
      teardownPeer()
      openCbs.clear()
      msgCbs.clear()
      oppIce.length = 0
    },
  }
}
