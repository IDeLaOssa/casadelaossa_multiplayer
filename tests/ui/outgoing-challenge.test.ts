import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  outgoing: null as null | ((list: unknown[]) => void),
  send: vi.fn(),
  cancel: vi.fn(),
  get: vi.fn(),
  unwatch: vi.fn(),
}))
vi.mock('../../src/core/challenges', () => ({
  CHALLENGE_TTL_MS: 30_000,
  sendChallenge: h.send,
  cancelChallenge: h.cancel,
  getChallenge: h.get,
  watchOutgoing: (_uid: string, cb: (l: unknown[]) => void) => {
    h.outgoing = cb
    return h.unwatch
  },
}))

const m = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('../../src/core/matches', () => ({ listMatchesOf: m.list }))

import { clearH2hCache } from '../../src/ui/components/h2h-line'
import { startChallengeFlow } from '../../src/ui/components/outgoing-challenge'

const ts = (ms: number) => ({ toMillis: () => ms })
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!

describe('reto enviado: caducidad y cancelación contra el servidor', () => {
  let expiresAt = 0
  const flows: Array<() => void> = []
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.replaceChildren()
    window.location.hash = '#/menu'
    h.send.mockReset().mockResolvedValue('c1')
    h.cancel.mockReset()
    h.get.mockReset()
    h.unwatch.mockReset()
    clearH2hCache()
    m.list.mockReset().mockResolvedValue([])
    expiresAt = Date.now() + 30_000
  })
  afterEach(() => {
    // Cierra los flujos que quedaron abiertos (no dejan oyentes de pagehide).
    for (const close of flows.splice(0)) close()
    vi.useRealTimers()
  })

  const pendingNow = () => h.outgoing!([{ id: 'c1', status: 'pending', matchId: null, expiresAt: ts(expiresAt) }])

  async function startDirect() {
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' }, game: 'chess', options: {} }))
    await flush()
    pendingNow()
  }

  it('con juego (revancha) muestra el cara a cara bajo el título', async () => {
    const win = { game: 'chess', players: ['a', 'b'], status: 'applied', reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'a', reason: 'normal' } } }
    m.list.mockResolvedValue([win])
    await startDirect()
    expect(m.list).toHaveBeenCalledWith('a', 1000)
    expect(document.querySelector('dialog .h2h-line')!.textContent).toBe('Historial en Ajedrez: 1–0')
  })

  it('al elegir juego, el cara a cara sigue al juego marcado', async () => {
    m.list.mockResolvedValue([])
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' } }))
    await flush()
    expect(document.querySelector('dialog .h2h-line')!.textContent).toBe('Primera vez en Ajedrez')
    const racing = document.querySelector<HTMLInputElement>('input[name="challenge-game"][value="racing"]')!
    racing.checked = true
    racing.dispatchEvent(new Event('change'))
    await flush()
    expect(document.querySelector('dialog .h2h-line')!.textContent).toBe('Primera vez en Carreras')
    expect(document.querySelectorAll('dialog .h2h-line')).toHaveLength(1)
  })

  it('con juego prefijado y opciones (ajedrez) muestra el formulario con el juego fijo y envía el ritmo elegido', async () => {
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' }, game: 'chess' }))
    await flush()
    expect(h.send).not.toHaveBeenCalled()
    expect(document.querySelector('input[name="challenge-game"]')).toBeNull()
    expect(document.querySelector('dialog .h2h-line')!.textContent).toBe('Primera vez en Ajedrez')
    const sel = document.querySelector<HTMLSelectElement>('select[name="time"]')!
    sel.value = '1+1'
    button('Enviar reto').click()
    await flush()
    expect(h.send).toHaveBeenCalledWith('b', 'chess', { time: '1+1' })
  })

  it('con juego prefijado de carreras permite elegir el circuito', async () => {
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' }, game: 'racing' }))
    await flush()
    expect(h.send).not.toHaveBeenCalled()
    expect(document.querySelectorAll('.option-card').length).toBeGreaterThan(1)
    button('Enviar reto').click()
    await flush()
    expect(h.send).toHaveBeenCalledWith('b', 'racing', expect.objectContaining({ circuit: expect.any(String) }))
  })

  it('la revancha y el juego sin opciones se envían directamente', async () => {
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' }, game: 'chess', options: { time: '3+2' }, rematch: true }))
    await flush()
    expect(h.send).toHaveBeenCalledWith('b', 'chess', { time: '3+2' })
  })

  it('si el historial no carga, la línea queda vacía y el reto sigue', async () => {
    m.list.mockRejectedValue(new Error('sin red'))
    await startDirect()
    expect(document.querySelector('dialog .h2h-line')!.textContent).toBe('')
    expect(document.querySelector('.waiting')).not.toBeNull()
  })

  it('el título es «Retar a Bea» con juego y «Revancha» solo con rematch', async () => {
    await startDirect()
    expect(document.querySelector('dialog h2')!.textContent).toBe('Retar a Bea')
    for (const close of flows.splice(0)) close()
    document.body.replaceChildren()
    flows.push(startChallengeFlow({ me: 'a', opponent: { uid: 'b', name: 'Bea' }, game: 'chess', options: {}, rematch: true }))
    await flush()
    expect(document.querySelector('dialog h2')!.textContent).toBe('Revancha')
  })

  it('la espera usa el estilo marcador (.toast-board) y conserva el texto y el contador', async () => {
    await startDirect()
    const board = document.querySelector('.toast-board')!
    expect(board).not.toBeNull()
    expect(board.textContent).toContain('Esperando respuesta… (30 s)')
    expect(board.querySelector('.countdown')!.textContent).toBe('30')
  })

  it('al caducar, si cancelar falla porque ya lo aceptó, va a la partida', async () => {
    h.cancel.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    h.get.mockResolvedValue({ id: 'c1', status: 'accepted', matchId: 'm9' })
    await startDirect()
    vi.advanceTimersByTime(30_500)
    await flush()
    expect(h.cancel).toHaveBeenCalledWith('c1')
    expect(window.location.hash).toBe('#/match/m9')
  })

  it('al caducar, si cancelar funciona, avisa de que no respondió', async () => {
    h.cancel.mockResolvedValue(undefined)
    await startDirect()
    vi.advanceTimersByTime(30_500)
    await flush()
    expect(document.querySelector('.challenge-final')!.textContent).toContain('no ha respondido a tiempo')
    expect(window.location.hash).toBe('#/menu')
  })

  it('una aceptación que llega tarde (tras el aviso de caducado) aún lleva a la partida', async () => {
    h.cancel.mockRejectedValue(new Error('red'))
    h.get.mockResolvedValue(null)
    await startDirect()
    vi.advanceTimersByTime(30_500)
    await flush()
    expect(document.querySelector('.challenge-final')).not.toBeNull()
    h.outgoing!([{ id: 'c1', status: 'accepted', matchId: 'm7', expiresAt: ts(expiresAt) }])
    expect(window.location.hash).toBe('#/match/m7')
  })

  it('tras 5 s de margen deja de escuchar', async () => {
    h.cancel.mockResolvedValue(undefined)
    await startDirect()
    vi.advanceTimersByTime(30_500)
    await flush()
    expect(h.unwatch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5_100)
    expect(h.unwatch).toHaveBeenCalled()
  })

  it('Cancelar que llega tarde (ya aceptado) lleva a la partida en vez de dejarla huérfana', async () => {
    h.cancel.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    h.get.mockResolvedValue({ id: 'c1', status: 'accepted', matchId: 'm3' })
    await startDirect()
    button('Cancelar').click()
    await flush()
    expect(window.location.hash).toBe('#/match/m3')
  })

  it('Cancelar a tiempo retira el reto y cierra', async () => {
    h.cancel.mockResolvedValue(undefined)
    await startDirect()
    button('Cancelar').click()
    await flush()
    expect(h.cancel).toHaveBeenCalledWith('c1')
    expect(document.querySelector('dialog')).toBeNull()
    expect(window.location.hash).toBe('#/menu')
  })

  it('al cerrar la pestaña (pagehide) con el reto pendiente lo retira', async () => {
    h.cancel.mockResolvedValue(undefined)
    await startDirect()
    window.dispatchEvent(new Event('pagehide'))
    expect(h.cancel).toHaveBeenCalledWith('c1')
  })

  it('pagehide sin reto pendiente (ya cerrado) no hace nada', async () => {
    h.cancel.mockResolvedValue(undefined)
    await startDirect()
    button('Cancelar').click()
    await flush()
    h.cancel.mockClear()
    window.dispatchEvent(new Event('pagehide'))
    expect(h.cancel).not.toHaveBeenCalled()
  })
})
