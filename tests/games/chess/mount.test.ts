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
    expect(games.map((g) => g.id)).toEqual(['chess', 'futsal', 'basketball', 'racing', 'airhockey'])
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
    // fuera de turno no se mueve nada (solo se prepara) y las piezas del rival no se cogen
    sq(t.hostEl, 'e7').click()
    expect(sq(t.hostEl, 'e7').classList.contains('selected')).toBe(false)
    sq(t.hostEl, 'e2').click()
    sq(t.hostEl, 'e4').click()
    expect(sq(t.guestEl, 'e2').getAttribute('aria-label')).toBe('e2, peón blanco')
    expect(sq(t.guestEl, 'e4').getAttribute('aria-label')).toBe('e4, vacía')
    sq(t.hostEl, 'e2').click() // cancela la preparada
    expect(t.hostEl.querySelectorAll('.premove, .selected')).toHaveLength(0)
    t.pair.guest.net.send({ t: 'move', san: 'e5', spent: 500 })
    t.pair.host.net.send({ t: 'move', san: 'g4', spent: 500 })
    sq(t.guestEl, 'd8').click()
    sq(t.guestEl, 'h4').click()
    expect(t.results).toMatchObject([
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
    expect(t.results).toMatchObject([
      { side: 'host', result: { winner: 'me', reason: 'resign' } },
      { side: 'guest', result: { winner: 'opponent', reason: 'resign' } },
    ])
  })

  it('tablas por acuerdo', () => {
    const t = setup()
    btn(t.hostEl, 'Ofrecer tablas').click()
    expect(btn(t.hostEl, 'Tablas ofrecidas').disabled).toBe(true)
    btn(t.guestEl, 'Aceptar').click()
    expect(t.results.map((r) => r.result)).toMatchObject([
      { winner: 'draw', reason: 'normal', score: 'Tablas por acuerdo' },
      { winner: 'draw', reason: 'normal', score: 'Tablas por acuerdo' },
    ])
  })

  it('pierde por tiempo quien agota su reloj', () => {
    const t = setup()
    vi.advanceTimersByTime(300_100)
    expect(t.results).toMatchObject([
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
    expect(results).toMatchObject([{ winner: 'me', reason: 'timeout' }])
  })

  it('ignora una bandera del rival contra mí si mi reloj aún tiene más de 2 s (va a disputa)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = setup()
    vi.advanceTimersByTime(10_000)
    t.pair.inject('guest', { t: 'flag', side: 'white' }) // falsa: a las blancas les quedan ~4:50
    // Las negras se creen su propia bandera; las blancas siguen jugando.
    expect(t.results).toMatchObject([{ side: 'guest', result: { winner: 'me', reason: 'timeout' } }])
    expect(t.hostEl.querySelector('.chess-status')!.textContent).toBe('Te toca mover.')
    sq(t.hostEl, 'e2').click()
    sq(t.hostEl, 'e4').click()
    expect(sq(t.hostEl, 'e4').getAttribute('aria-label')).toBe('e4, peón blanco')
    expect(warn).toHaveBeenCalled()
    // Tampoco al recargar se acepta.
    t.host.destroy()
    const again = document.createElement('div')
    chessModule.mount(again, t.pair.host)
    expect(t.results).toHaveLength(1)
  })

  it('acepta la bandera honesta del rival cuando mi reloj está a 2 s o menos', () => {
    const results: MatchResult[] = []
    const pair = createLocalSession(chessModule, { sync: true, onFinish: (_s, r) => results.push(r) })
    const el = document.createElement('div')
    chessModule.mount(el, pair.host) // solo blancas
    vi.advanceTimersByTime(298_500)
    expect(results).toEqual([])
    pair.inject('guest', { t: 'flag', side: 'white' })
    expect(results).toMatchObject([{ winner: 'opponent', reason: 'timeout' }])
  })

  it('arrastrar: la pieza fantasma va en document.body, fuera del tablero, y se retira al soltar', () => {
    const t = setup()
    const board = t.hostEl.querySelector('.chess-board')!
    const pe = (type: string, target: Element, x: number, y: number) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }))
    pe('pointerdown', sq(t.hostEl, 'e2'), 10, 10)
    pe('pointermove', board, 40, 40)
    const layer = document.querySelector('.chess-drag-layer') as HTMLElement
    expect(layer.parentElement).toBe(document.body)
    expect(board.contains(layer)).toBe(false)
    expect(layer.querySelector('.chess-ghost')!.classList.contains('w')).toBe(true)
    expect(layer.style.position).toBe('fixed')
    pe('pointerup', board, 40, 40)
    expect(document.querySelector('.chess-drag-layer')).toBeNull()
    // destroy a mitad de un arrastre también la retira
    pe('pointerdown', sq(t.hostEl, 'd2'), 10, 10)
    pe('pointermove', board, 40, 40)
    expect(document.querySelector('.chess-drag-layer')).not.toBeNull()
    t.host.destroy()
    expect(document.querySelector('.chess-drag-layer')).toBeNull()
  })

  it('si la jugada no vuelve por el canal, se desbloquea a los 10 s', () => {
    const pair = createLocalSession(chessModule, { sync: true })
    pair.host.net.send = () => {} // se pierde
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const el = document.createElement('div')
    chessModule.mount(el, pair.host)
    sq(el, 'e2').click()
    sq(el, 'e4').click()
    sq(el, 'd2').click()
    expect(sq(el, 'd2').classList.contains('selected')).toBe(false) // bloqueado
    vi.advanceTimersByTime(10_000)
    expect(warn).toHaveBeenCalled()
    sq(el, 'd2').click()
    expect(sq(el, 'd2').classList.contains('selected')).toBe(true)
    warn.mockRestore()
  })

  it('si send lanza, no se queda bloqueado', () => {
    const pair = createLocalSession(chessModule, { sync: true })
    pair.host.net.send = () => { throw new Error('red') }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const el = document.createElement('div')
    chessModule.mount(el, pair.host)
    sq(el, 'e2').click()
    sq(el, 'e4').click()
    sq(el, 'd2').click()
    expect(sq(el, 'd2').classList.contains('selected')).toBe(true)
    expect(vi.getTimerCount()).toBe(1) // solo el reloj
    err.mockRestore()
  })

  it('los mensajes entrantes no roban el foco (botones y selector de promoción)', () => {
    const t = setup()
    const offer = btn(t.guestEl, 'Ofrecer tablas')
    offer.focus()
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 1 })
    t.pair.host.net.send({ t: 'offer-draw' })
    expect(document.activeElement).toBe(offer)
    // promoción
    const seq = ['h4', 'g5', 'hxg5', 'h6', 'gxh6', 'a6', 'h7', 'a5']
    const u = setup()
    seq.forEach((san, i) => (i % 2 === 0 ? u.pair.host : u.pair.guest).net.send({ t: 'move', san, spent: 100 }))
    sq(u.hostEl, 'h7').click()
    sq(u.hostEl, 'g8').click()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('dama blanca')
    const cancel = btn(u.hostEl, 'Cancelar')
    cancel.focus()
    u.pair.guest.net.send({ t: 'offer-draw' })
    expect(document.activeElement).toBe(cancel)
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

describe('piezas capturadas y material', () => {
  const jugar = (t: ReturnType<typeof setup>, sans: string[]) =>
    sans.forEach((san, i) => (i % 2 === 0 ? t.pair.host : t.pair.guest).net.send({ t: 'move', san, spent: 100 }))
  const capt = (root: HTMLElement, side: 'top' | 'bottom') =>
    root.querySelectorAll<HTMLElement>('.chess-player')[side === 'top' ? 0 : 1]!.querySelector<HTMLElement>('.chess-captured')!

  it('sin capturas no hay piezas ni «+N»', () => {
    const t = setup()
    expect(capt(t.hostEl, 'bottom').textContent).toBe('')
    expect(capt(t.hostEl, 'top').textContent).toBe('')
  })

  it('muestra bajo cada nombre lo que ha capturado y «+N» al que va por delante', () => {
    const t = setup()
    jugar(t, ['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7+', 'Kxf7'])
    // en el tablero de blancas: abajo = blancas (capturaron un peón), arriba = negras (capturaron una dama)
    const bajo = capt(t.hostEl, 'bottom')
    const alto = capt(t.hostEl, 'top')
    expect(bajo.querySelectorAll('.chess-cap-piece')).toHaveLength(1)
    expect(bajo.textContent).toContain('♟')
    expect(alto.textContent).toContain('♛')
    expect(bajo.querySelector('.chess-adv')).toBeNull()
    expect(alto.querySelector('.chess-adv')!.textContent).toBe('+8')
    // el invitado ve lo mismo con las posiciones cambiadas
    expect(capt(t.guestEl, 'bottom').querySelector('.chess-adv')!.textContent).toBe('+8')
  })

  it('agrupa las piezas repetidas', () => {
    const t = setup()
    jugar(t, ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxg2'])
    // blancas capturaron 1 peón; negras 2 peones
    const negras = capt(t.hostEl, 'top')
    expect(negras.querySelectorAll('.chess-cap-piece')).toHaveLength(2)
    expect(negras.querySelector('.chess-adv')!.textContent).toBe('+1')
  })
})

describe('flechas con el botón derecho', () => {
  const pe = (type: string, target: Element, button: number, x = 0, y = 0) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button, pointerId: 1, clientX: x, clientY: y }))
  const marcas = (root: HTMLElement) => root.querySelectorAll('.chess-board svg .chess-arrow, .chess-board svg .chess-circle')
  const derecho = (root: HTMLElement, a: string, b: string) => {
    pe('pointerdown', sq(root, a), 2)
    pe('pointerup', sq(root, b), 2)
  }

  it('arrastrar con el derecho dibuja una flecha; repetir la quita', () => {
    const t = setup()
    derecho(t.hostEl, 'e2', 'e4')
    expect(t.hostEl.querySelectorAll('.chess-board svg .chess-arrow')).toHaveLength(1)
    derecho(t.hostEl, 'e2', 'e4')
    expect(marcas(t.hostEl)).toHaveLength(0)
  })

  it('derecho sobre la misma casilla dibuja un círculo', () => {
    const t = setup()
    derecho(t.hostEl, 'd4', 'd4')
    expect(t.hostEl.querySelectorAll('.chess-board svg .chess-circle')).toHaveLength(1)
  })

  it('el clic izquierdo las borra', () => {
    const t = setup()
    derecho(t.hostEl, 'e2', 'e4')
    derecho(t.hostEl, 'd4', 'd4')
    expect(marcas(t.hostEl)).toHaveLength(2)
    pe('pointerdown', sq(t.hostEl, 'a3'), 0)
    expect(marcas(t.hostEl)).toHaveLength(0)
  })

  it('una jugada nueva las borra', () => {
    const t = setup()
    derecho(t.hostEl, 'e2', 'e4')
    t.pair.host.net.send({ t: 'move', san: 'e4', spent: 100 })
    expect(marcas(t.hostEl)).toHaveLength(0)
  })

  it('el menú contextual del tablero queda prevenido', () => {
    const t = setup()
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
    sq(t.hostEl, 'e2').dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('el derecho no selecciona, mueve ni agarra piezas', () => {
    const t = setup()
    derecho(t.hostEl, 'e2', 'e4')
    expect(sq(t.hostEl, 'e2').classList.contains('selected')).toBe(false)
    expect(sq(t.hostEl, 'e4').classList.contains('target')).toBe(false)
    expect(sq(t.hostEl, 'e2').getAttribute('aria-label')).toBe('e2, peón blanco')
    expect(document.querySelector('.chess-drag-layer')).toBeNull()
    // un clic izquierdo normal sigue seleccionando
    sq(t.hostEl, 'e2').click()
    expect(sq(t.hostEl, 'e2').classList.contains('selected')).toBe(true)
    // marcar con el derecho con una pieza seleccionada no la deselecciona ni la mueve
    derecho(t.hostEl, 'e2', 'e4')
    expect(sq(t.hostEl, 'e2').classList.contains('selected')).toBe(true)
    expect(sq(t.hostEl, 'e2').getAttribute('aria-label')).toContain('peón blanco')
  })

  it('las flechas respetan la orientación de las negras (capa por tablero)', () => {
    const t = setup()
    derecho(t.guestEl, 'e7', 'e5')
    const l = t.guestEl.querySelector('.chess-arrow line')!
    // con negras abajo el rango 7 está cerca del fondo → y 6.5
    expect(Number(l.getAttribute('y1'))).toBeCloseTo(6.5)
    expect(t.hostEl.querySelectorAll('.chess-arrow')).toHaveLength(0)
  })

  it('arrastrar con el izquierdo sigue moviendo piezas', () => {
    const t = setup()
    const board = t.hostEl.querySelector('.chess-board')!
    pe('pointerdown', sq(t.hostEl, 'e2'), 0, 10, 10)
    pe('pointermove', board, 0, 40, 40)
    expect(document.querySelector('.chess-drag-layer')).not.toBeNull()
    pe('pointerup', board, 0, 40, 40)
    expect(document.querySelector('.chess-drag-layer')).toBeNull()
  })
})

describe('estadísticas al terminar', () => {
  it('finish lleva Jugadas, Capturas y Material', () => {
    const t = setup()
    const seq = ['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7+', 'Kxf7', 'd4', 'Nxd4', 'c3', 'Nf3+', 'Nxf3']
    seq.forEach((san, i) => (i % 2 === 0 ? t.pair.host : t.pair.guest).net.send({ t: 'move', san, spent: 100 }))
    t.pair.guest.net.send({ t: 'resign' })
    const host = t.results.find((r) => r.side === 'host')!.result
    const guest = t.results.find((r) => r.side === 'guest')!.result
    expect(host.stats!.rows.map((r) => r.label)).toEqual(['Jugadas', 'Capturas', 'Material'])
    const fila = (r: typeof host, l: string) => r.stats!.rows.find((x) => x.label === l)!
    // blancas: 6 jugadas; negras: 5. Capturas: blancas 2 (peón f7, caballo f3), negras 2 (dama, peón d4)
    expect(fila(host, 'Jugadas')).toMatchObject({ me: '6', opp: '5' })
    expect(fila(host, 'Capturas')).toMatchObject({ me: '2', opp: '2' })
    // blancas: peón (1) + caballo (3) capturados; negras: dama (9) + peón (1)
    expect(fila(host, 'Material')).toMatchObject({ me: '0', opp: '+6' })
    expect(fila(guest, 'Material')).toMatchObject({ me: '+6', opp: '0' })
    expect(fila(guest, 'Jugadas')).toMatchObject({ me: '5', opp: '6' })
  })
})
