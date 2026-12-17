import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Cb = (snap: { val: () => unknown; exists: () => boolean }) => void
const h = vi.hoisted(() => ({
  sets: [] as { path: string; value: string }[],
  pushed: [] as { path: string; value: string }[],
  removed: [] as string[],
  values: new Map<string, { cb: unknown; unsub: ReturnType<typeof vi.fn> }>(),
  children: new Map<string, { cb: unknown; unsub: ReturnType<typeof vi.fn> }>(),
}))

vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path: string) => ({ path }),
  set: (r: { path: string }, value: string) => (h.sets.push({ path: r.path, value }), Promise.resolve()),
  push: (r: { path: string }, value: string) => (h.pushed.push({ path: r.path, value }), Promise.resolve()),
  remove: (r: { path: string }) => (h.removed.push(r.path), Promise.resolve()),
  onValue: (r: { path: string }, cb: unknown) => {
    const unsub = vi.fn()
    h.values.set(r.path, { cb, unsub })
    return unsub
  },
  onChildAdded: (r: { path: string }, cb: unknown) => {
    const unsub = vi.fn()
    h.children.set(r.path, { cb, unsub })
    return unsub
  },
}))

import { createWebRtc, detectRoute, iceServers, STUN_SERVERS } from '../../src/net/webrtc'

class FakeChannel {
  readyState = 'connecting'
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  sent: string[] = []
  close = vi.fn(() => {
    this.readyState = 'closed'
  })
  send = vi.fn((d: string) => void this.sent.push(d))
  open() {
    this.readyState = 'open'
    this.onopen?.()
  }
}
class FakePeer {
  static all: FakePeer[] = []
  cfg: RTCConfiguration
  channel = new FakeChannel()
  calls: string[] = []
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  connectionState = 'new'
  ondatachannel: ((e: { channel: FakeChannel }) => void) | null = null
  close = vi.fn()
  createDataChannel = vi.fn(() => this.channel)
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'OFFER' }))
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'ANSWER' }))
  setLocalDescription = vi.fn(async () => void this.calls.push('setLocal'))
  setRemoteDescription = vi.fn(async () => void this.calls.push('setRemote'))
  addIceCandidate = vi.fn(async (c: unknown) => void this.calls.push('ice:' + JSON.stringify(c)))
  constructor(cfg: RTCConfiguration) {
    this.cfg = cfg
    FakePeer.all.push(this)
  }
}

const fb = { rtdb: {} } as never
const makePeer = (cfg: RTCConfiguration) => new FakePeer(cfg) as unknown as RTCPeerConnection
const mk = (isHost: boolean) => createWebRtc({ matchId: 'm1', myUid: 'me', oppUid: 'op', isHost, fb, makePeer })
const snap = (v: unknown) => ({ val: () => v, exists: () => v !== null && v !== undefined })
const emitValue = (path: string, v: unknown) => (h.values.get(path)!.cb as Cb)(snap(v))
const emitIce = (v: unknown) => (h.children.get('rtc/m1/op/ice')!.cb as Cb)(snap(v))
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const offerStr = (sid: string) => JSON.stringify({ sid, sdp: { type: 'offer', sdp: 'O-' + sid } })
const hostSid = () => JSON.parse(h.sets.find((s) => s.path === 'rtc/m1/me/offer')!.value).sid as string

beforeEach(() => {
  h.sets.length = 0
  h.pushed.length = 0
  h.removed.length = 0
  h.values.clear()
  h.children.clear()
  FakePeer.all.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('createWebRtc: anfitrión', () => {
  it('usa STUN público, crea el canal game ordenado y publica la oferta con sid', async () => {
    mk(true)
    await flush()
    const pc = FakePeer.all[0]
    expect(pc.cfg.iceServers).toEqual(STUN_SERVERS)
    expect(pc.createDataChannel).toHaveBeenCalledWith('game', { ordered: true })
    const offer = h.sets.find((s) => s.path === 'rtc/m1/me/offer')!
    const parsed = JSON.parse(offer.value)
    expect(parsed.sdp).toEqual({ type: 'offer', sdp: 'OFFER' })
    expect(typeof parsed.sid).toBe('string')
    expect(pc.calls[0]).toBe('setLocal')
  })

  it('al arrancar borra sus propios offer, answer e ice (no la señalización del rival)', async () => {
    mk(true)
    await flush()
    expect(h.removed.sort()).toEqual(['rtc/m1/me/answer', 'rtc/m1/me/ice', 'rtc/m1/me/offer'])
  })

  it('aplica la respuesta con su sid y publica sus candidatos etiquetados', async () => {
    mk(true)
    await flush()
    const sid = hostSid()
    const pc = FakePeer.all[0]
    pc.onicecandidate!({ candidate: { toJSON: () => ({ candidate: 'c1' }) } })
    expect(JSON.parse(h.pushed[0].value)).toEqual({ sid, c: { candidate: 'c1' } })
    expect(h.pushed[0].path).toBe('rtc/m1/me/ice')
    emitValue('rtc/m1/op/answer', JSON.stringify({ sid, sdp: { type: 'answer', sdp: 'A' } }))
    await flush()
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'A' })
  })

  it('ignora una respuesta vieja con otro sid', async () => {
    mk(true)
    await flush()
    emitValue('rtc/m1/op/answer', JSON.stringify({ sid: 'viejo', sdp: { type: 'answer', sdp: 'A' } }))
    await flush()
    expect(FakePeer.all[0].setRemoteDescription).not.toHaveBeenCalled()
  })

  it('un ICE del rival anterior a la respuesta se aplica después de setRemoteDescription; los de otro sid se descartan', async () => {
    mk(true)
    await flush()
    const sid = hostSid()
    const pc = FakePeer.all[0]
    emitIce(JSON.stringify({ sid, c: { candidate: 'buena' } }))
    emitIce(JSON.stringify({ sid: 'viejo', c: { candidate: 'vieja' } }))
    await flush()
    expect(pc.addIceCandidate).not.toHaveBeenCalled()
    emitValue('rtc/m1/op/answer', JSON.stringify({ sid, sdp: { type: 'answer', sdp: 'A' } }))
    await flush()
    expect(pc.calls).toEqual(['setLocal', 'setRemote', 'ice:{"candidate":"buena"}'])
    emitIce(JSON.stringify({ sid, c: { candidate: 'tardia' } }))
    await flush()
    expect(pc.addIceCandidate).toHaveBeenCalledTimes(2)
  })
})

describe('createWebRtc: invitado', () => {
  it('al recibir la oferta aplica setRemoteDescription y luego escribe answer con el mismo sid', async () => {
    mk(false)
    emitValue('rtc/m1/op/offer', offerStr('s1'))
    await flush()
    const pc = FakePeer.all[0]
    expect(pc.calls.slice(0, 2)).toEqual(['setRemote', 'setLocal'])
    expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'O-s1' })
    const answer = h.sets.find((s) => s.path === 'rtc/m1/me/answer')!
    expect(JSON.parse(answer.value)).toEqual({ sid: 's1', sdp: { type: 'answer', sdp: 'ANSWER' } })
  })

  it('un ICE llegado antes que la oferta se aplica tras setRemoteDescription', async () => {
    mk(false)
    emitIce(JSON.stringify({ sid: 's1', c: { candidate: 'x' } }))
    await flush()
    expect(FakePeer.all).toHaveLength(0)
    emitValue('rtc/m1/op/offer', offerStr('s1'))
    await flush()
    expect(FakePeer.all[0].calls).toEqual(['setRemote', 'setLocal', 'ice:{"candidate":"x"}'])
  })

  it('oferta vieja y luego la nueva: solo se contesta la nueva y se descartan los ICE viejos', async () => {
    mk(false)
    emitValue('rtc/m1/op/offer', offerStr('viejo'))
    emitValue('rtc/m1/op/offer', offerStr('nuevo'))
    await flush()
    const answers = h.sets.filter((s) => s.path === 'rtc/m1/me/answer').map((s) => JSON.parse(s.value).sid)
    expect(answers).toEqual(['nuevo'])
    expect(FakePeer.all[0].close).toHaveBeenCalled()
    emitIce(JSON.stringify({ sid: 'viejo', c: { candidate: 'v' } }))
    emitIce(JSON.stringify({ sid: 'nuevo', c: { candidate: 'n' } }))
    await flush()
    expect(FakePeer.all[1].addIceCandidate).toHaveBeenCalledTimes(1)
    expect(FakePeer.all[1].addIceCandidate).toHaveBeenCalledWith({ candidate: 'n' })
    expect(FakePeer.all[0].addIceCandidate).not.toHaveBeenCalled()
  })

  it('renegocia: si el anfitrión recarga y publica otra oferta, cierra el peer anterior y contesta la nueva', async () => {
    const link = mk(false)
    emitValue('rtc/m1/op/offer', offerStr('a'))
    await flush()
    FakePeer.all[0].ondatachannel!({ channel: FakePeer.all[0].channel })
    FakePeer.all[0].channel.open()
    expect(link.isOpen()).toBe(true)
    emitValue('rtc/m1/op/offer', offerStr('b'))
    await flush()
    expect(FakePeer.all[0].close).toHaveBeenCalled()
    expect(link.isOpen()).toBe(false)
    expect(FakePeer.all).toHaveLength(2)
    expect(h.sets.filter((s) => s.path === 'rtc/m1/me/answer').map((s) => JSON.parse(s.value).sid)).toEqual(['a', 'b'])
    // La misma oferta repetida no reinicia nada.
    emitValue('rtc/m1/op/offer', offerStr('b'))
    await flush()
    expect(FakePeer.all).toHaveLength(2)
  })

  it('un ICE de la oferta nueva que llega antes que la propia oferta se aplica (sid residual distinto)', async () => {
    mk(false)
    emitValue('rtc/m1/op/offer', offerStr('a'))
    await flush()
    emitIce(JSON.stringify({ sid: 'b', c: { candidate: 'adelantado' } }))
    await flush()
    expect(FakePeer.all[0].addIceCandidate).not.toHaveBeenCalled()
    emitValue('rtc/m1/op/offer', offerStr('b'))
    await flush()
    expect(FakePeer.all[1].addIceCandidate).toHaveBeenCalledWith({ candidate: 'adelantado' })
  })

  it('el canal que llega ya abierto marca abierto y dispara onOpen', async () => {
    const link = mk(false)
    const open = vi.fn()
    link.onOpen(open)
    emitValue('rtc/m1/op/offer', offerStr('a'))
    await flush()
    const pc = FakePeer.all[0]
    pc.channel.readyState = 'open'
    pc.ondatachannel!({ channel: pc.channel })
    expect(link.isOpen()).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('el nuevo canal abierto vuelve a disparar onOpen', async () => {
    const link = mk(false)
    const open = vi.fn()
    link.onOpen(open)
    emitValue('rtc/m1/op/offer', offerStr('a'))
    await flush()
    FakePeer.all[0].ondatachannel!({ channel: FakePeer.all[0].channel })
    FakePeer.all[0].channel.open()
    emitValue('rtc/m1/op/offer', offerStr('b'))
    await flush()
    FakePeer.all[1].ondatachannel!({ channel: FakePeer.all[1].channel })
    FakePeer.all[1].channel.open()
    expect(open).toHaveBeenCalledTimes(2)
  })
})

describe('createWebRtc: recarga del invitado', () => {
  it('si la answer pasa a null tras negociar, el anfitrión publica una oferta con otro sid', async () => {
    mk(true)
    await flush()
    const sid1 = hostSid()
    emitValue('rtc/m1/op/answer', JSON.stringify({ sid: sid1, sdp: { type: 'answer', sdp: 'A' } }))
    await flush()
    h.sets.length = 0
    emitValue('rtc/m1/op/answer', null)
    await flush()
    expect(FakePeer.all).toHaveLength(2)
    expect(FakePeer.all[0].close).toHaveBeenCalled()
    const sid2 = hostSid()
    expect(sid2).not.toBe(sid1)
    // y acepta la respuesta de la nueva negociación
    emitValue('rtc/m1/op/answer', JSON.stringify({ sid: sid2, sdp: { type: 'answer', sdp: 'B' } }))
    await flush()
    expect(FakePeer.all[1].setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'B' })
  })

  it('una answer null sin haber negociado no reinicia nada', async () => {
    mk(true)
    await flush()
    emitValue('rtc/m1/op/answer', null)
    await flush()
    expect(FakePeer.all).toHaveLength(1)
  })
})

describe('createWebRtc: onClose', () => {
  it('se dispara al cerrarse el canal tras haber estado abierto, una sola vez', async () => {
    const link = mk(true)
    await flush()
    const cb = vi.fn()
    link.onClose(cb)
    const ch = FakePeer.all[0].channel
    ch.open()
    ch.onclose!()
    expect(cb).toHaveBeenCalledTimes(1)
    expect(link.isOpen()).toBe(false)
    FakePeer.all[0].connectionState = 'failed'
    FakePeer.all[0].onconnectionstatechange!()
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('se dispara si el peer pasa a failed tras haber estado abierto', async () => {
    const link = mk(true)
    await flush()
    const cb = vi.fn()
    link.onClose(cb)
    FakePeer.all[0].channel.open()
    FakePeer.all[0].connectionState = 'failed'
    FakePeer.all[0].onconnectionstatechange!()
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('no se dispara si nunca llegó a abrirse', async () => {
    const link = mk(true)
    await flush()
    const cb = vi.fn()
    link.onClose(cb)
    FakePeer.all[0].channel.onclose!()
    FakePeer.all[0].connectionState = 'failed'
    FakePeer.all[0].onconnectionstatechange!()
    expect(cb).not.toHaveBeenCalled()
  })

  it('no se dispara por nuestro propio close() ni por renegociar', async () => {
    const link = mk(false)
    const cb = vi.fn()
    link.onClose(cb)
    emitValue('rtc/m1/op/offer', offerStr('a'))
    await flush()
    FakePeer.all[0].ondatachannel!({ channel: FakePeer.all[0].channel })
    FakePeer.all[0].channel.open()
    emitValue('rtc/m1/op/offer', offerStr('b'))
    await flush()
    link.close()
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('createWebRtc: canal de datos', () => {
  const opened = async () => {
    const link = mk(true)
    await flush()
    return { link, ch: FakePeer.all[0].channel }
  }

  it('onOpen se dispara al abrir el canal y isOpen pasa a true', async () => {
    const { link, ch } = await opened()
    const open = vi.fn()
    link.onOpen(open)
    expect(link.isOpen()).toBe(false)
    ch.open()
    expect(open).toHaveBeenCalledTimes(1)
    expect(link.isOpen()).toBe(true)
  })

  it('send no hace nada hasta que el canal está abierto y luego serializa a JSON', async () => {
    const { link, ch } = await opened()
    link.send({ a: 1 })
    expect(ch.send).not.toHaveBeenCalled()
    ch.open()
    link.send({ a: 1 })
    expect(ch.sent).toEqual(['{"a":1}'])
  })

  it('un mensaje JSON llega parseado y uno corrupto se ignora', async () => {
    const { link, ch } = await opened()
    const got = vi.fn()
    link.onMessage(got)
    ch.open()
    ch.onmessage!({ data: '{"x":2}' })
    ch.onmessage!({ data: '{no json' })
    expect(got).toHaveBeenCalledTimes(1)
    expect(got).toHaveBeenCalledWith({ x: 2 })
  })

  it('un oyente que lanza no impide entregar a los demás', async () => {
    const { link, ch } = await opened()
    const got = vi.fn()
    link.onMessage(() => {
      throw new Error('x')
    })
    link.onMessage(got)
    ch.open()
    ch.onmessage!({ data: '1' })
    expect(got).toHaveBeenCalledWith(1)
  })

  it('el desuscriptor de onMessage deja de entregar', async () => {
    const { link, ch } = await opened()
    const got = vi.fn()
    const off = link.onMessage(got)
    ch.open()
    off()
    ch.onmessage!({ data: '1' })
    expect(got).not.toHaveBeenCalled()
  })
})

describe('createWebRtc: close', () => {
  it('cierra canal y peer, quita todos los listeners y no deja nada vivo', async () => {
    const link = mk(true)
    await flush()
    const pc = FakePeer.all[0]
    const open = vi.fn()
    const got = vi.fn()
    link.onOpen(open)
    link.onMessage(got)
    const ch = pc.channel
    link.close()
    expect(pc.close).toHaveBeenCalled()
    expect(ch.close).toHaveBeenCalled()
    for (const s of [...h.values.values(), ...h.children.values()]) expect(s.unsub).toHaveBeenCalled()
    // El onOpen de después no dispara y send no hace nada.
    ch.onopen?.()
    ch.readyState = 'open'
    link.send({ a: 1 })
    expect(open).not.toHaveBeenCalled()
    expect(ch.send).not.toHaveBeenCalled()
    expect(link.isOpen()).toBe(false)
    expect(pc.onicecandidate).toBeNull()
    link.close() // idempotente
    expect(pc.close).toHaveBeenCalledTimes(1)
  })

  it('tras close no se publica ni se aplica nada aunque lleguen eventos tardíos', async () => {
    const link = mk(false)
    emitValue('rtc/m1/op/offer', offerStr('s1'))
    link.close()
    await flush()
    expect(h.sets.filter((s) => s.path.endsWith('/answer'))).toHaveLength(0)
    emitIce(JSON.stringify({ sid: 's1', c: { candidate: 'x' } }))
    await flush()
    expect(FakePeer.all[0].addIceCandidate).not.toHaveBeenCalled()
  })

  it('close con el invitado cierra el peer vigente', async () => {
    const link = mk(false)
    emitValue('rtc/m1/op/offer', offerStr('s1'))
    await flush()
    link.close()
    expect(FakePeer.all[0].close).toHaveBeenCalled()
  })
})

describe('servidores ICE y ruta TURN', () => {
  it('sin credenciales solo usa STUN', () => {
    expect(iceServers({})).toEqual(STUN_SERVERS)
    expect(iceServers({ VITE_TURN_USERNAME: 'u', VITE_TURN_CREDENTIAL: ' ' })).toEqual(STUN_SERVERS)
  })

  it('con credenciales añade el TURN (UDP, TCP y TLS) con usuario y contraseña', () => {
    const servers = iceServers({ VITE_TURN_USERNAME: 'usr', VITE_TURN_CREDENTIAL: 'pwd' })
    expect(servers[0]).toEqual(STUN_SERVERS[0])
    const turn = servers[1]
    expect(turn.username).toBe('usr')
    expect(turn.credential).toBe('pwd')
    const urls = turn.urls as string[]
    expect(urls.some((u) => u.startsWith('turn:') && !u.includes('tcp'))).toBe(true)
    expect(urls.some((u) => u.includes('transport=tcp'))).toBe(true)
    expect(urls.some((u) => u.startsWith('turns:') && u.includes(':443'))).toBe(true)
  })

  it('el peer se crea con los servidores ICE indicados', async () => {
    const ice = iceServers({ VITE_TURN_USERNAME: 'u', VITE_TURN_CREDENTIAL: 'p' })
    createWebRtc({ matchId: 'm1', myUid: 'me', oppUid: 'op', isHost: true, fb, makePeer, ice })
    await flush()
    expect(FakePeer.all[0].cfg.iceServers).toEqual(ice)
  })

  const statsOf = (rows: Record<string, unknown>[]) =>
    ({ getStats: async () => new Map(rows.map((r) => [r.id, r])) }) as unknown as RTCPeerConnection

  it('detectRoute: relay en el par elegido → turn; host/srflx → direct', async () => {
    const rows = (localType: string) => [
      { id: 't', type: 'transport', selectedCandidatePairId: 'p' },
      { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r', state: 'succeeded' },
      { id: 'l', type: 'local-candidate', candidateType: localType },
      { id: 'r', type: 'remote-candidate', candidateType: 'srflx' },
    ]
    expect(await detectRoute(statsOf(rows('relay')))).toBe('turn')
    expect(await detectRoute(statsOf(rows('srflx')))).toBe('direct')
  })

  it('detectRoute: sin transporte usa el par nominado; sin datos → null', async () => {
    const rows = [
      { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r', state: 'succeeded', nominated: true },
      { id: 'l', type: 'local-candidate', candidateType: 'host' },
      { id: 'r', type: 'remote-candidate', candidateType: 'relay' },
    ]
    expect(await detectRoute(statsOf(rows))).toBe('turn')
    expect(await detectRoute(statsOf([]))).toBeNull()
    expect(await detectRoute({} as RTCPeerConnection)).toBeNull()
  })

  it('route() informa del TURN tras abrir el canal y vuelve a null al cerrarse', async () => {
    const link = mk(true)
    await flush()
    const pc = FakePeer.all[0] as FakePeer & { getStats?: () => Promise<Map<string, unknown>> }
    pc.getStats = async () =>
      new Map<string, unknown>([
        ['t', { id: 't', type: 'transport', selectedCandidatePairId: 'p' }],
        ['p', { id: 'p', type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }],
        ['l', { id: 'l', type: 'local-candidate', candidateType: 'relay' }],
        ['r', { id: 'r', type: 'remote-candidate', candidateType: 'host' }],
      ])
    expect(link.route()).toBeNull()
    pc.channel.open()
    await flush()
    expect(link.route()).toBe('turn')
    link.close()
    expect(link.route()).toBeNull()
  })
})
