import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchResult } from '../../../src/core/contracts'
import { chessModule } from '../../../src/games/chess'
import { createLocalSession } from '../../../src/games/local-session'

type Sent = { t: string; san?: string; spent?: number }

function setup() {
  const results: { side: string; result: MatchResult }[] = []
  const pair = createLocalSession(chessModule, { sync: true, onFinish: (side, result) => results.push({ side, result }) })
  const sent: Sent[] = [] // lo que envía el invitado (negras), que es quien prepara
  const send = pair.guest.net.send.bind(pair.guest.net)
  pair.guest.net.send = (d) => {
    sent.push(d as Sent)
    send(d)
  }
  const hostEl = document.createElement('div')
  const guestEl = document.createElement('div')
  document.body.append(hostEl, guestEl)
  const host = chessModule.mount(hostEl, pair.host)
  const guest = chessModule.mount(guestEl, pair.guest)
  return { pair, results, sent, hostEl, guestEl, host, guest }
}

const sq = (root: HTMLElement, s: string) => root.querySelector<HTMLButtonElement>(`[data-square="${s}"]`)!
const tap = (root: HTMLElement, ...s: string[]) => s.forEach((x) => sq(root, x).click())
const btn = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!
const prepared = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.chess-sq.premove')].map((b) => b.dataset.square).sort()
/** La preparada se juega en una microtarea, detrás de la jugada del rival. */
const flush = () => Promise.resolve()
const hostMoves = async (t: ReturnType<typeof setup>, san: string) => {
  t.pair.host.net.send({ t: 'move', san, spent: 100 })
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('jugada preparada en la partida', () => {
  it('marca las dos casillas y no envía nada antes de tiempo', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    expect(prepared(t.guestEl)).toEqual(['e5', 'e7'])
    expect(sq(t.guestEl, 'e5').getAttribute('aria-label')).toContain('jugada preparada')
    expect(t.guestEl.querySelector('.chess-status')!.textContent).toContain('preparada')
    vi.advanceTimersByTime(20_000)
    await flush()
    expect(t.sent).toEqual([])
    expect(prepared(t.hostEl)).toEqual([])
  })

  it('si es legal se juega sola al llegar la del rival, una sola vez', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([{ t: 'move', san: 'e5', spent: 0 }])
    expect(sq(t.hostEl, 'e5').getAttribute('aria-label')).toBe('e5, peón negro')
    expect(prepared(t.guestEl)).toEqual([])
    await hostMoves(t, 'Nf3')
    expect(t.sent).toHaveLength(1)
  })

  it('si no es legal se descarta', async () => {
    const t = setup()
    tap(t.guestEl, 'f8', 'c5') // el peón de e7 tapa
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([])
    expect(prepared(t.guestEl)).toEqual([])
    expect(t.guestEl.querySelector('.chess-status')!.textContent).toBe('Te toca mover.')
  })

  it('cancelar con el origen o con otra casilla vacía', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5', 'e7')
    expect(prepared(t.guestEl)).toEqual([])
    tap(t.guestEl, 'e7', 'e5', 'h4')
    expect(prepared(t.guestEl)).toEqual([])
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([])
  })

  it('arrastrando también se prepara', async () => {
    const t = setup()
    const board = t.guestEl.querySelector('.chess-board')!
    const pe = (type: string, target: Element, x: number) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: 0 }))
    document.elementFromPoint = () => sq(t.guestEl, 'e5')
    pe('pointerdown', sq(t.guestEl, 'e7'), 0)
    pe('pointermove', board, 40)
    pe('pointerup', board, 40)
    expect(prepared(t.guestEl)).toEqual(['e5', 'e7'])
    await hostMoves(t, 'e4')
    expect(t.sent).toMatchObject([{ t: 'move', san: 'e5' }])
    // @ts-expect-error jsdom no trae elementFromPoint: se quita el falso
    delete document.elementFromPoint
  })

  it('con solo el origen elegido, al tocarme la selección sigue y se puede terminar', async () => {
    const t = setup()
    tap(t.guestEl, 'e7')
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([])
    expect(sq(t.guestEl, 'e7').classList.contains('selected')).toBe(true)
    tap(t.guestEl, 'e5')
    expect(t.sent).toMatchObject([{ t: 'move', san: 'e5' }])
  })

  it('coronación preparada: dama y sin selector', async () => {
    const t = setup()
    const seq = ['a3', 'h5', 'a4', 'h4', 'a5', 'h3', 'a6', 'hxg2', 'axb7']
    seq.forEach((san, i) => (i % 2 === 0 ? t.pair.host : t.pair.guest).net.send({ t: 'move', san, spent: 100 }))
    // turno de negras: unas jugadas más, con el peón en g2, hasta que toque a las blancas
    t.pair.guest.net.send({ t: 'move', san: 'Nf6', spent: 100 })
    await hostMoves(t, 'h3')
    t.pair.guest.net.send({ t: 'move', san: 'Ng8', spent: 100 })
    await hostMoves(t, 'Nf3')
    t.pair.guest.net.send({ t: 'move', san: 'Nf6', spent: 100 })
    t.sent.length = 0
    tap(t.guestEl, 'g2', 'h1')
    expect(prepared(t.guestEl)).toEqual(['g2', 'h1'])
    await hostMoves(t, 'Nc3')
    expect(t.sent).toEqual([{ t: 'move', san: 'gxh1=Q', spent: 0 }])
    expect(t.guestEl.querySelector<HTMLElement>('.chess-promo')!.hidden).toBe(true)
    expect(sq(t.hostEl, 'h1').getAttribute('aria-label')).toBe('h1, dama negra')
  })

  it('si la jugada del rival acaba la partida, no se envía', async () => {
    const t = setup()
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 100 })
    t.pair.guest.net.send({ t: 'move', san: 'e5', spent: 100 })
    t.pair.host.net.send({ t: 'move', san: 'Qh5', spent: 100 })
    t.pair.guest.net.send({ t: 'move', san: 'Nc6', spent: 100 })
    t.pair.host.net.send({ t: 'move', san: 'Bc4', spent: 100 })
    t.pair.guest.net.send({ t: 'move', san: 'Nf6', spent: 100 })
    t.sent.length = 0
    tap(t.guestEl, 'f6', 'h5')
    await hostMoves(t, 'Qxf7#')
    expect(t.sent).toEqual([])
    expect(prepared(t.guestEl)).toEqual([])
    expect(t.results).toHaveLength(2)
    // acabada la partida ya no se prepara nada
    tap(t.guestEl, 'a7', 'a6')
    expect(prepared(t.guestEl)).toEqual([])
  })

  it('tablas, abandono y reloj siguen funcionando con una preparada', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    btn(t.guestEl, 'Ofrecer tablas').click()
    expect(prepared(t.guestEl)).toEqual(['e5', 'e7'])
    btn(t.hostEl, 'Rechazar').click()
    btn(t.guestEl, 'Rendirse').click()
    btn(t.guestEl, 'Sí, rendirme').click()
    expect(t.results).toMatchObject([
      { side: 'host', result: { winner: 'me', reason: 'resign' } },
      { side: 'guest', result: { winner: 'opponent', reason: 'resign' } },
    ])
    expect(prepared(t.guestEl)).toEqual([])
    expect(t.sent.map((m) => m.t)).toEqual(['offer-draw', 'resign'])

    const u = setup()
    tap(u.guestEl, 'e7', 'e5')
    vi.advanceTimersByTime(300_100) // a las blancas se les acaba el tiempo
    await flush()
    expect(u.results).toMatchObject([
      { side: 'host', result: { reason: 'timeout' } },
      { side: 'guest', result: { reason: 'timeout' } },
    ])
    expect(prepared(u.guestEl)).toEqual([])
    expect(u.sent.filter((m) => m.t === 'move')).toEqual([])
  })

  it('una recarga la descarta', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    t.guest.destroy()
    const again = document.createElement('div')
    chessModule.mount(again, t.pair.guest)
    expect(prepared(again)).toEqual([])
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([])
  })

  it('perder la conexión la descarta', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    window.dispatchEvent(new Event('offline'))
    expect(prepared(t.guestEl)).toEqual([])
    await hostMoves(t, 'e4')
    expect(t.sent).toEqual([])
  })

  it('destroy() entre la jugada del rival y la preparada no envía nada', async () => {
    const t = setup()
    tap(t.guestEl, 'e7', 'e5')
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 100 })
    t.guest.destroy()
    await flush()
    expect(t.sent).toEqual([])
  })
})
