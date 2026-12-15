import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchResult, MatchSession } from '../../../src/core/contracts'
import { chessModule } from '../../../src/games/chess'
import { getGame, games } from '../../../src/games/registry'
import { createLocalSession } from '../../../src/games/local-session'

function setup() {
  const results: { side: string; result: MatchResult }[] = []
  const pair = createLocalSession(chessModule, { sync: true, onFinish: (side, result) => results.push({ side, result }) })
  // cuenta oyentes activos del canal
  let active = 0
  for (const s of [pair.host, pair.guest] as MatchSession[]) {
    const orig = s.net.onMessage.bind(s.net)
    s.net.onMessage = (cb) => {
      active++
      const off = orig(cb)
      let done = false
      return () => {
        if (!done) active--
        done = true
        off()
      }
    }
  }
  const hostEl = document.createElement('div')
  const guestEl = document.createElement('div')
  document.body.append(hostEl, guestEl)
  const host = chessModule.mount(hostEl, pair.host)
  const guest = chessModule.mount(guestEl, pair.guest)
  return { pair, results, hostEl, guestEl, host, guest, active: () => active }
}

const sq = (root: HTMLElement, s: string) => root.querySelector<HTMLButtonElement>(`[data-square="${s}"]`)!
const btn = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] })
})
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('registro', () => {
  it('incluye el ajedrez', () => {
    expect(games.map((g) => g.id)).toEqual(['chess'])
    expect(getGame('chess')).toBe(chessModule)
    expect(chessModule).toMatchObject({ id: 'chess', name: 'Ajedrez', mode: 'turns' })
  })
})

describe('montaje del ajedrez', () => {
  it('pinta el tablero accesible y gira el de negras', () => {
    const t = setup()
    expect(sq(t.hostEl, 'e2').getAttribute('aria-label')).toBe('e2, peón blanco')
    expect(sq(t.hostEl, 'd8').getAttribute('aria-label')).toBe('d8, dama negra')
    expect(sq(t.hostEl, 'e4').getAttribute('aria-label')).toBe('e4, vacía')
    const first = (el: HTMLElement) => (el.querySelector('[data-square]') as HTMLElement).dataset.square
    expect(first(t.hostEl)).toBe('a8')
    expect(first(t.guestEl)).toBe('h1')
  })

  it('clic-clic mueve, muestra jugadas legales y el mate del loco termina en ambos', () => {
    const t = setup()
    sq(t.hostEl, 'f2').click()
    expect(sq(t.hostEl, 'f3').classList.contains('target')).toBe(true)
    expect(sq(t.hostEl, 'f4').classList.contains('target')).toBe(true)
    sq(t.hostEl, 'f3').click()
    expect(sq(t.guestEl, 'f3').getAttribute('aria-label')).toBe('f3, peón blanco')
    expect(sq(t.guestEl, 'f3').classList.contains('last')).toBe(true)
    // las negras no pueden mover piezas blancas ni fuera de turno
    sq(t.hostEl, 'e2').click()
    expect(sq(t.hostEl, 'e2').classList.contains('selected')).toBe(false)
    t.pair.guest.net.send({ t: 'move', san: 'e5', spent: 500 })
    t.pair.host.net.send({ t: 'move', san: 'g4', spent: 500 })
    sq(t.guestEl, 'd8').click()
    sq(t.guestEl, 'h4').click()
    expect(t.results).toEqual([
      { side: 'host', result: { winner: 'opponent', reason: 'normal', score: 'Jaque mate' } },
      { side: 'guest', result: { winner: 'me', reason: 'normal', score: 'Jaque mate' } },
    ])
    expect(sq(t.hostEl, 'e1').classList.contains('check')).toBe(true)
  })

  it('promoción con selector', () => {
    const t = setup()
    const seq = ['h4', 'g5', 'hxg5', 'h6', 'gxh6', 'a6', 'h7', 'a5']
    seq.forEach((san, i) => (i % 2 === 0 ? t.pair.host : t.pair.guest).net.send({ t: 'move', san, spent: 100 }))
    sq(t.hostEl, 'h7').click()
    sq(t.hostEl, 'g8').click()
    const picker = t.hostEl.querySelector<HTMLElement>('.chess-promo')!
    expect(picker.hidden).toBe(false)
    const choices = [...picker.querySelectorAll('.chess-promo-btn')].map((b) => b.getAttribute('aria-label'))
    expect(choices).toEqual(['dama blanca', 'torre blanca', 'alfil blanco', 'caballo blanco'])
    picker.querySelector<HTMLButtonElement>('[aria-label="caballo blanco"]')!.click()
    expect(picker.hidden).toBe(true)
    expect(sq(t.guestEl, 'g8').getAttribute('aria-label')).toBe('g8, caballo blanco')
  })

  it('al recargar reconstruye el tablero desde los mensajes', () => {
    const t = setup()
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 10_000 })
    t.pair.guest.net.send({ t: 'move', san: 'e5', spent: 15_000 })
    t.guest.destroy()
    const again = document.createElement('div')
    chessModule.mount(again, t.pair.guest)
    expect(sq(again, 'e4').getAttribute('aria-label')).toBe('e4, peón blanco')
    expect(sq(again, 'e5').getAttribute('aria-label')).toBe('e5, peón negro')
    const clocks = [...again.querySelectorAll('.chess-clock')].map((c) => c.textContent)
    expect(clocks).toEqual(['4:53', '4:48']) // arriba el rival (blancas), abajo yo (negras)
  })

  it('rendirse con confirmación', () => {
    const t = setup()
    btn(t.guestEl, 'Rendirse').click()
    expect(t.results).toEqual([])
    btn(t.guestEl, 'Sí, rendirme').click()
    expect(t.results).toEqual([
      { side: 'host', result: { winner: 'me', reason: 'resign' } },
      { side: 'guest', result: { winner: 'opponent', reason: 'resign' } },
    ])
  })

  it('tablas por acuerdo', () => {
    const t = setup()
    btn(t.hostEl, 'Ofrecer tablas').click()
    expect(btn(t.hostEl, 'Tablas ofrecidas').disabled).toBe(true)
    btn(t.guestEl, 'Aceptar').click()
    expect(t.results.map((r) => r.result)).toEqual([
      { winner: 'draw', reason: 'normal', score: 'Tablas por acuerdo' },
      { winner: 'draw', reason: 'normal', score: 'Tablas por acuerdo' },
    ])
  })

  it('pierde por tiempo quien agota su reloj', () => {
    const t = setup()
    vi.advanceTimersByTime(300_100)
    expect(t.results).toEqual([
      { side: 'host', result: { winner: 'opponent', reason: 'timeout' } },
      { side: 'guest', result: { winner: 'me', reason: 'timeout' } },
    ])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('el rival canta la bandera tras el margen si el afectado no lo hace', () => {
    const results: MatchResult[] = []
    const pair = createLocalSession(chessModule, { sync: true, onFinish: (_s, r) => results.push(r) })
    const el = document.createElement('div')
    chessModule.mount(el, pair.guest) // solo negras: las blancas no envían nada
    vi.advanceTimersByTime(301_000)
    expect(results).toEqual([])
    vi.advanceTimersByTime(1_200)
    expect(results).toEqual([{ winner: 'me', reason: 'timeout' }])
  })

  it('destroy() vacía el contenedor y no deja oyentes ni temporizadores', () => {
    const t = setup()
    expect(t.active()).toBe(2)
    expect(vi.getTimerCount()).toBe(2)
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 1 })
    t.host.destroy()
    t.guest.destroy()
    t.host.destroy() // idempotente
    expect(t.hostEl.childElementCount).toBe(0)
    expect(t.guestEl.childElementCount).toBe(0)
    expect(t.active()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    t.pair.inject('host', { t: 'resign' })
    vi.advanceTimersByTime(600_000)
    expect(t.results).toEqual([])
  })
})
