import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MatchDoc } from '../../src/core/types'

const h = vi.hoisted(() => ({
  match: null as null | ((m: unknown) => void),
  finish: vi.fn(),
  mount: vi.fn(),
  preload: vi.fn(async () => ({})),
  mode: 'turns' as 'turns' | 'realtime' | 'racing',
  immersive: false,
  champion: null as string | null,
  setPlaying: vi.fn(async () => {}),
  reactions: undefined as undefined | { send: () => boolean; on: () => () => void },
}))
vi.mock('../../src/core/matches', () => ({
  watchMatch: (_id: string, cb: (m: unknown) => void) => {
    h.match = cb
    return () => {}
  },
  claimAbandon: vi.fn(async () => {}),
}))
vi.mock('../../src/core/presence', () => ({
  setPlaying: h.setPlaying,
  watchPresence: () => () => {},
}))
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([
      { uid: 'a', name: 'Ana', avatar: null, ratings: {} },
      { uid: 'b', name: 'Bea', avatar: null, ratings: {} },
    ])
    return () => {}
  },
  ratingOf: () => ({ elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 }),
}))
vi.mock('../../src/core/session', () => ({
  createMatchSession: () => ({ finish: h.finish, net: { close() {} }, reactions: h.reactions }),
}))
vi.mock('../../src/games/registry', async () => {
  const { raceScoreFits } = await import('../../src/games/racing/race')
  return {
    getGame: () =>
      h.mode === 'turns'
        ? { id: 'chess', name: 'Ajedrez', mode: 'turns', mount: h.mount }
        : h.mode === 'racing'
          ? { id: 'racing', name: 'Carreras', mode: 'realtime', mount: h.mount, preload: h.preload, checkScore: raceScoreFits }
          : { id: 'airhockey', name: 'Air hockey', mode: 'realtime', mount: h.mount, preload: h.preload, immersive: h.immersive },
  }
})
vi.mock('../../src/ui/champion', async (original) => ({
  ...(await original<typeof import('../../src/ui/champion')>()),
  watchChampion: (cb: (uid: string | null) => void) => {
    cb(h.champion)
    return () => {}
  },
}))
vi.mock('../../src/input/keyboard-mouse', () => ({
  createKeyboardMouseInput: () => ({ get: () => 0, destroy() {} }),
}))

import { opponentReportToAccept, render } from '../../src/ui/screens/match'
import { VS_KEY } from '../../src/ui/components/vs-screen'

const base = (reports: MatchDoc['reports']): MatchDoc =>
  ({ game: 'chess', players: ['a', 'b'], options: {}, challengeId: 'c', status: 'active', reports, eloDelta: null, createdAt: null, finishedAt: null }) as unknown as MatchDoc

describe('opponentReportToAccept', () => {
  it('acepta la rendición del rival (me nombra ganador)', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'a', reason: 'resign' } }), 'a')).toEqual({ winner: 'me', reason: 'resign' })
  })
  it('no acepta una "rendición" que me da por perdedor (reporte falsificado)', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'resign' } }), 'a')).toBeNull()
  })
  it('nunca concede un abandono con la partida a la vista', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'abandon' } }), 'a')).toBeNull()
  })
  it('ignora otros motivos, mi propio reporte y partidas no activas', () => {
    expect(opponentReportToAccept(base({ b: { winner: 'b', reason: 'timeout' } }), 'a')).toBeNull()
    expect(opponentReportToAccept(base({ b: { winner: 'a', reason: 'resign' }, a: { winner: 'a', reason: 'resign' } }), 'a')).toBeNull()
    expect(opponentReportToAccept({ ...base({ b: { winner: 'a', reason: 'resign' } }), status: 'finished' }, 'a')).toBeNull()
  })
})

describe('pantalla de partida: reporte del rival', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.finish.mockReset()
    h.mount.mockReset().mockReturnValue({ destroy() {} })
  })
  afterEach(() => document.body.replaceChildren())

  it('un abandono reclamado por el rival no me hace perder mientras juego', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    h.match!(base({ b: { winner: 'b', reason: 'abandon' } }))
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })

  it('una "rendición" que me da por perdedor no se confirma', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    h.match!(base({ b: { winner: 'b', reason: 'resign' } }))
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })

  it('la rendición real del rival se acepta, también si ya estaba al montar', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({ b: { winner: 'a', reason: 'resign' } }))
    expect(h.mount).toHaveBeenCalled()
    expect(h.finish).toHaveBeenCalledWith({ winner: 'me', reason: 'resign' })
    stop()
  })
})

describe('pantalla de partida: pantalla VS', () => {
  let host: HTMLElement
  const fresh = (ageMs: number): MatchDoc => ({ ...base({}), createdAt: { toMillis: () => Date.now() - ageMs } }) as unknown as MatchDoc
  beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    window.location.hash = '#/match/m1'
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.finish.mockReset()
    h.setPlaying.mockClear()
    h.mount.mockReset().mockReturnValue({ destroy() {} })
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('partida recién creada: sale el VS y el juego se monta solo al terminar', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    expect(host.querySelector('.vs-screen')).not.toBeNull()
    expect(h.mount).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3199)
    expect(h.mount).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    return Promise.resolve().then(() => {
      expect(host.querySelector('.vs-screen')).toBeNull()
      expect(h.mount).toHaveBeenCalledTimes(1)
      stop()
    })
  })

  it('«jugando» se marca al entrar en el VS (no al montar) y una sola vez', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    expect(h.mount).not.toHaveBeenCalled()
    expect(h.setPlaying).toHaveBeenCalledTimes(1)
    expect(h.setPlaying).toHaveBeenCalledWith('a', true)
    await vi.advanceTimersByTimeAsync(3200)
    expect(h.mount).toHaveBeenCalledTimes(1)
    expect(h.setPlaying).toHaveBeenCalledTimes(1)
    stop()
  })

  it('si la partida termina durante el VS, se desmarca «jugando»', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    h.match!({ ...fresh(2000), status: 'finished' } as unknown as MatchDoc)
    await vi.advanceTimersByTimeAsync(3200)
    expect(h.setPlaying).toHaveBeenLastCalledWith('a', false)
    stop()
  })

  it('partida reanudada (60 s): se monta sin VS', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(60_000))
    expect(host.querySelector('.vs-screen')).toBeNull()
    expect(h.mount).toHaveBeenCalledTimes(1)
    expect(h.setPlaying).toHaveBeenCalledTimes(1)
    expect(h.setPlaying).toHaveBeenCalledWith('a', true)
    stop()
  })

  it('la clave de sessionStorage se marca al empezar el VS', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    expect(sessionStorage.getItem(VS_KEY('m1'))).toBeNull()
    h.match!(fresh(2000))
    expect(sessionStorage.getItem(VS_KEY('m1'))).not.toBeNull()
    stop()
  })

  it('si la clave ya estaba (recarga), no se repite el VS', () => {
    sessionStorage.setItem(VS_KEY('m1'), '1')
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    expect(host.querySelector('.vs-screen')).toBeNull()
    expect(h.mount).toHaveBeenCalledTimes(1)
    stop()
  })

  it('salir durante el VS: se cancela, no quedan timers y el juego nunca se monta', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    vi.advanceTimersByTime(1000)
    stop()
    expect(host.querySelector('.vs-screen')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.mount).not.toHaveBeenCalled()
  })

  it('un cambio de la partida tras salir no monta nada', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    stop()
    h.match!(fresh(2000))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.mount).not.toHaveBeenCalled()
  })

  it('la partida pasa a finished durante el VS: navega al resultado y no monta', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    h.match!({ ...fresh(2000), status: 'finished' } as unknown as MatchDoc)
    await vi.advanceTimersByTimeAsync(3200)
    expect(window.location.hash).toBe('#/result/m1')
    expect(h.mount).not.toHaveBeenCalled()
    stop()
  })

  it('yo ya reporté durante el VS: navega al resultado y no monta', async () => {
    window.location.hash = '#/match/m1'
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    h.match!({ ...fresh(2000), reports: { a: { winner: 'a', reason: 'resign' } } } as unknown as MatchDoc)
    await vi.advanceTimersByTimeAsync(3200)
    expect(window.location.hash).toBe('#/result/m1')
    expect(h.mount).not.toHaveBeenCalled()
    stop()
  })

  it('un juego con preload se precarga al entrar, antes de que termine el VS', () => {
    h.mode = 'realtime'
    h.preload.mockClear()
    try {
      const stop = render(host, { id: 'm1', uid: 'a' })
      h.match!(fresh(2000))
      expect(host.querySelector('.vs-screen')).not.toBeNull()
      expect(h.mount).not.toHaveBeenCalled()
      expect(h.preload).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      h.mode = 'turns'
    }
  })

  it('una rendición del rival durante el VS se acepta al montar', async () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(fresh(2000))
    h.match!({ ...fresh(2000), reports: { b: { winner: 'a', reason: 'resign' } } } as unknown as MatchDoc)
    expect(h.finish).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3200)
    expect(h.mount).toHaveBeenCalledTimes(1)
    expect(h.finish).toHaveBeenCalledWith({ winner: 'me', reason: 'resign' })
    stop()
  })
})

describe('pantalla de partida: el rival registró el final (juegos en tiempo real)', () => {
  let host: HTMLElement
  const NOTICE = 'Tu rival ha dado la partida por terminada'
  const ahBase = (reports: MatchDoc['reports']): MatchDoc => ({ ...base(reports), game: 'airhockey' }) as MatchDoc
  const panel = () => host.querySelector<HTMLElement>('.match-confirm')
  /** El botón «Confirmar», solo si se ve (dentro de un panel no oculto). */
  const confirmBtn = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Confirmar' && !b.closest('[hidden]'))
  beforeEach(() => {
    vi.useFakeTimers()
    h.mode = 'realtime'
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.finish.mockReset()
    h.mount.mockReset().mockReturnValue({ destroy() {} })
  })
  afterEach(() => {
    h.mode = 'turns'
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('a los 4 s ofrece confirmar el marcador del rival; Confirmar reporta el ganador complementario', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' } }))
    expect(host.textContent).not.toContain(NOTICE)
    vi.advanceTimersByTime(3900)
    expect(panel()?.hidden ?? true).toBe(true)
    expect(confirmBtn()).toBeUndefined()
    vi.advanceTimersByTime(200)
    expect(panel()!.hidden).toBe(false)
    expect(panel()!.textContent).toContain('Bea dice que ha ganado 3-7. ¿Confirmar el resultado?')
    expect(host.textContent).not.toContain(NOTICE)
    confirmBtn()!.click()
    expect(h.finish).toHaveBeenCalledTimes(1)
    expect(h.finish).toHaveBeenCalledWith({ winner: 'opponent', score: '3-7' })
    stop()
  })

  it('si el rival me da por ganador, Confirmar reporta mi victoria con el mismo marcador', () => {
    const stop = render(host, { id: 'm1', uid: 'b' })
    h.match!(ahBase({ a: { winner: 'b', reason: 'normal', score: '2-7' } }))
    vi.advanceTimersByTime(4000)
    expect(panel()!.textContent).toContain('Ana dice que has ganado 2-7. ¿Confirmar el resultado?')
    confirmBtn()!.click()
    expect(h.finish).toHaveBeenCalledWith({ winner: 'me', score: '2-7' })
    stop()
  })

  it('si mi partida termina en esos 4 s (llega la instantánea final), no sale el panel', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' } }))
    vi.advanceTimersByTime(2000)
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' }, a: { winner: 'b', reason: 'normal', score: '3-7' } }))
    vi.advanceTimersByTime(5000)
    expect(confirmBtn()).toBeUndefined()
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })

  it.each([
    ['el marcador no cuadra con el ganador', { winner: 'b', reason: 'normal', score: '7-3' }],
    ['el formato no es «n-n»', { winner: 'b', reason: 'normal', score: '3-7-1' }],
    ['demasiadas cifras', { winner: 'b', reason: 'normal', score: '3-700' }],
  ] as const)('sin panel y con el aviso de disputa si %s', (_n, report) => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: report }))
    vi.advanceTimersByTime(5000)
    expect(confirmBtn()).toBeUndefined()
    expect(host.textContent).toContain(NOTICE)
    stop()
  })

  it('sin panel si el ganador no es ninguno de los dos', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'zz', reason: 'normal', score: '3-7' } }))
    vi.advanceTimersByTime(5000)
    expect(confirmBtn()).toBeUndefined()
    stop()
  })

  it('cuando llega mi propio reporte se oculta el panel', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' } }))
    vi.advanceTimersByTime(4100)
    expect(confirmBtn()).toBeDefined()
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' }, a: { winner: 'b', reason: 'normal', score: '3-7' } }))
    expect(confirmBtn()).toBeUndefined()
    stop()
  })

  it('mi reporte dentro de los 4 s cancela el temporizador', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' } }))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' }, a: { winner: 'b', reason: 'normal', score: '3-7' } }))
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it('salir antes de los 4 s no deja temporizadores', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'normal', score: '3-7' } }))
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('un reporte sin marcador sigue mostrando el aviso de antes', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(ahBase({}))
    h.match!(ahBase({ b: { winner: 'b', reason: 'abandon' } }))
    vi.advanceTimersByTime(5000)
    expect(host.textContent).toContain(NOTICE)
    expect(confirmBtn()).toBeUndefined()
    stop()
  })

  describe('carreras: marcador de tiempos «m:ss.d-m:ss.d» (anfitrión primero), DNF quien no terminó', () => {
    const rcBase = (reports: MatchDoc['reports']): MatchDoc => ({ ...base(reports), game: 'racing' }) as MatchDoc
    beforeEach(() => {
      h.mode = 'racing'
    })

    it.each([
      ['el invitado ganó con mejor tiempo', 'a', 'b', '1:24.0-1:23.4', 'Bea dice que ha ganado 1:24.0-1:23.4', 'opponent'],
      ['el anfitrión ganó y yo (invitado) no terminé', 'b', 'a', '1:23.4-DNF', 'Ana dice que ha ganado 1:23.4-DNF', 'opponent'],
      ['el rival me da por ganador: yo (anfitrión) terminé y él no', 'a', 'a', '0:58.2-DNF', 'Bea dice que has ganado 0:58.2-DNF', 'me'],
      ['el anfitrión ganó por menos de una décima (mismo marcador)', 'b', 'a', '1:23.4-1:23.4', 'Ana dice que ha ganado 1:23.4-1:23.4', 'opponent'],
    ] as const)('ofrece confirmarlo si %s', (_n, uid, winner, score, text, mine) => {
      const opp = uid === 'a' ? 'b' : 'a'
      const stop = render(host, { id: 'm1', uid })
      h.match!(rcBase({}))
      h.match!(rcBase({ [opp]: { winner, reason: 'normal', score } }))
      vi.advanceTimersByTime(4100)
      expect(panel()!.hidden).toBe(false)
      expect(panel()!.textContent).toContain(text)
      confirmBtn()!.click()
      expect(h.finish).toHaveBeenCalledWith({ winner: mine, score })
      stop()
    })

    it.each([
      ['el tiempo del ganador es peor', { winner: 'b', reason: 'normal', score: '1:20.0-1:23.4' }],
      ['el ganador no terminó', { winner: 'b', reason: 'normal', score: '1:20.0-DNF' }],
      ['nadie terminó', { winner: 'b', reason: 'normal', score: 'DNF-DNF' }],
      ['el formato no es de tiempos', { winner: 'b', reason: 'normal', score: '3-7' }],
      ['los segundos pasan de 59', { winner: 'b', reason: 'normal', score: '1:99.0-1:23.4' }],
    ] as const)('sin panel y con el aviso de disputa si %s', (_n, report) => {
      const stop = render(host, { id: 'm1', uid: 'a' })
      h.match!(rcBase({}))
      h.match!(rcBase({ b: report }))
      vi.advanceTimersByTime(5000)
      expect(confirmBtn()).toBeUndefined()
      expect(host.textContent).toContain(NOTICE)
      stop()
    })
  })

  it('el ajedrez (turns) no cambia: aviso de siempre y sin panel', () => {
    h.mode = 'turns'
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    h.match!(base({ b: { winner: 'b', reason: 'normal', score: '1-0' } }))
    expect(host.textContent).toContain(NOTICE)
    vi.advanceTimersByTime(5000)
    expect(confirmBtn()).toBeUndefined()
    expect(h.finish).not.toHaveBeenCalled()
    stop()
  })
})

describe('pantalla de partida: reacciones', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.mount.mockReset().mockReturnValue({ destroy() {} })
    h.reactions = { send: () => true, on: () => () => {} }
  })
  afterEach(() => {
    h.reactions = undefined
    document.body.replaceChildren()
  })

  it('monta el botón 😀 si la sesión tiene reactions y lo quita al salir', () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    expect(host.querySelector('.reactions-toggle')).not.toBeNull()
    stop()
    expect(host.querySelector('.reactions-toggle')).toBeNull()
  })

  it('no lo monta sin reactions (ajedrez)', () => {
    h.reactions = undefined
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    expect(host.querySelector('.reactions-toggle')).toBeNull()
    stop()
  })
})

describe('pantalla de partida: modo inmersivo', () => {
  let host: HTMLElement
  const main = () => host.querySelector('.screen-match')!
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.finish.mockReset()
    h.mount.mockReset().mockReturnValue({ destroy() {} })
    h.mode = 'realtime'
    h.immersive = true
    h.reactions = { send: () => true, on: () => () => {} }
  })
  afterEach(() => {
    h.mode = 'turns'
    h.immersive = false
    h.reactions = undefined
    document.body.replaceChildren()
  })

  const open = () => {
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!({ ...base({}), game: 'airhockey' })
    return stop
  }

  it('pone is-immersive al montar el juego y la quita al salir', () => {
    const stop = open()
    expect(main().classList.contains('is-immersive')).toBe(true)
    const el = main()
    stop()
    expect(el.classList.contains('is-immersive')).toBe(false)
  })

  it('sin tarjetas ni VS: menú con 😀 a su izquierda y dos anclas para las burbujas', () => {
    const stop = open()
    expect(host.querySelector('.match-player')).toBeNull()
    expect(host.querySelector('.match-vs')).toBeNull()
    const corner = host.querySelector('.match-corner')!
    const buttons = [...corner.querySelectorAll('button')]
    const at = (sel: string) => buttons.indexOf(corner.querySelector<HTMLButtonElement>(sel)!)
    expect(at('.reactions-toggle')).toBeGreaterThanOrEqual(0)
    expect(at('.reactions-toggle')).toBeLessThan(at('.match-menu-btn'))
    expect(host.querySelector('.match-anchor.match-me')).not.toBeNull()
    expect(host.querySelector('.match-anchor.match-opponent')).not.toBeNull()
    stop()
  })

  it('el campeón lleva el trofeo también en el marcador del juego, sin cambiar su nombre', () => {
    h.champion = 'b'
    h.mount.mockReset().mockImplementation((stage: HTMLElement) => {
      for (const [side, name] of [['me', 'Ana'], ['opponent', 'Bea']]) {
        const e = document.createElement('span')
        e.dataset.player = side
        e.textContent = name!
        stage.append(e)
      }
      return { destroy() {} }
    })
    const stop = open()
    const me = host.querySelector('[data-player="me"]')!
    const opp = host.querySelector('[data-player="opponent"]')!
    expect(opp.hasAttribute('data-champion')).toBe(true)
    expect(me.hasAttribute('data-champion')).toBe(false)
    expect(opp.textContent).toBe('Bea')
    stop()
    h.champion = null
  })

  it('«Abandonar» del menú pide confirmación antes de rendirse', async () => {
    const stop = open()
    host.querySelector<HTMLButtonElement>('.match-menu-btn')!.click()
    host.querySelector<HTMLButtonElement>('.btn-leave')!.click()
    const dialog = document.querySelector('dialog')!
    expect(dialog.textContent).toContain('¿Abandonar la partida?')
    expect(h.finish).not.toHaveBeenCalled()
    ;[...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Abandonar')!.click()
    await Promise.resolve()
    expect(h.finish).toHaveBeenCalledWith({ winner: 'opponent', reason: 'resign' })
    stop()
  })

  it('el ajedrez no la lleva y sigue con sus tarjetas', () => {
    h.mode = 'turns'
    const stop = render(host, { id: 'm1', uid: 'a' })
    h.match!(base({}))
    expect(main().classList.contains('is-immersive')).toBe(false)
    expect(host.querySelectorAll('.match-player')).toHaveLength(2)
    expect(host.querySelector('.match-corner')).toBeNull()
    stop()
  })
})
