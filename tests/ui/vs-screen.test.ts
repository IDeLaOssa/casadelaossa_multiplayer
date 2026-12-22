import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserDoc } from '../../src/core/types'
const champion = vi.hoisted(() => ({ value: null as string | null }))
vi.mock('../../src/ui/champion', async () => {
  const actual = await vi.importActual<typeof import('../../src/ui/champion')>('../../src/ui/champion')
  return {
    withTrophy: actual.withTrophy,
    watchChampion: (cb: (uid: string | null) => void) => {
      cb(champion.value)
      return () => {}
    },
  }
})
import { VS_KEY, markVsSeen, shouldShowVs, showVs } from '../../src/ui/components/vs-screen'

const store = (seen: string[] = []): Pick<Storage, 'getItem'> => ({ getItem: (k) => (seen.includes(k) ? '1' : null) })

describe('shouldShowVs', () => {
  it('partida recién creada y no vista → true', () => {
    expect(shouldShowVs('m1', 95_000, 100_000, store())).toBe(true)
  })
  it('partida de hace 25 s → false', () => {
    expect(shouldShowVs('m1', 75_000, 100_000, store())).toBe(false)
  })
  it('sin fecha de creación → false', () => {
    expect(shouldShowVs('m1', null, 100_000, store())).toBe(false)
  })
  it('ya vista → false', () => {
    expect(shouldShowVs('m1', 95_000, 100_000, store([VS_KEY('m1')]))).toBe(false)
  })
  it('un almacenamiento que lanza no rompe: se muestra', () => {
    const broken = {
      getItem: () => {
        throw new Error('bloqueado')
      },
    }
    expect(shouldShowVs('m1', 95_000, 100_000, broken)).toBe(true)
  })
})

describe('markVsSeen', () => {
  it('guarda la clave de la partida', () => {
    const setItem = vi.fn()
    markVsSeen('m1', { setItem })
    expect(setItem).toHaveBeenCalledWith('vs-visto:m1', '1')
  })
  it('un almacenamiento que lanza no rompe', () => {
    expect(() =>
      markVsSeen('m1', {
        setItem: () => {
          throw new Error('lleno')
        },
      }),
    ).not.toThrow()
  })
})

const user = (uid: string, name: string, elo?: number): UserDoc =>
  ({ uid, name, photoURL: null, avatar: null, ratings: elo ? { chess: { elo, games: 3, wins: 1, losses: 1, draws: 1 } } : {}, lastMatchId: null }) as unknown as UserDoc

describe('showVs', () => {
  let host: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.replaceChildren(host)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })
  const open = () => showVs(host, { me: user('a', 'Ana', 1350), opp: user('b', 'Bea'), game: 'chess' })
  const overlay = () => host.querySelector('.vs-screen')

  it('el campeón lleva 🏆 tras el nombre', () => {
    champion.value = 'b'
    open()
    expect([...host.querySelectorAll('.vs-name')].map((e) => e.textContent)).toEqual(['Ana', 'Bea 🏆'])
    champion.value = null
  })

  it('muestra nombres, VS, ELO de cada uno en ese juego y el juego', () => {
    open()
    const el = overlay()!
    expect(el.getAttribute('role')).toBe('status')
    const text = el.textContent!
    expect(text).toContain('Ana')
    expect(text).toContain('Bea')
    expect(text).toContain('VS')
    expect(text).toContain('1350')
    expect(text).toContain('1200')
    expect(text).toContain('Ajedrez')
  })

  it('lleva una línea de cara a cara bajo la fila de jugadores', async () => {
    const win = { game: 'chess', players: ['a', 'b'], status: 'applied', reports: { a: { winner: 'a', reason: 'normal' }, b: { winner: 'a', reason: 'normal' } } }
    const loadMatches = vi.fn().mockResolvedValue([win, win])
    showVs(host, { me: user('a', 'Ana', 1350), opp: user('b', 'Bea'), game: 'chess', loadMatches })
    const line = host.querySelector('.vs-screen .h2h-line')!
    expect(line).not.toBeNull()
    expect(host.querySelector('.vs-row')!.nextElementSibling!.contains(line)).toBe(true)
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(loadMatches).toHaveBeenCalledWith('a')
    expect(line.textContent).toBe('Historial en Ajedrez: 2–0')
  })

  it('cuenta atrás 3, 2, 1, ¡YA! y se retira al terminar', async () => {
    const { done } = open()
    let resolved = false
    void done.then(() => (resolved = true))
    const count = () => host.querySelector('.vs-count')?.textContent
    vi.advanceTimersByTime(599)
    expect(count()).toBeFalsy()
    vi.advanceTimersByTime(1)
    expect(count()).toBe('3')
    vi.advanceTimersByTime(700)
    expect(count()).toBe('2')
    vi.advanceTimersByTime(700)
    expect(count()).toBe('1')
    vi.advanceTimersByTime(700)
    expect(count()).toBe('¡YA!')
    vi.advanceTimersByTime(499)
    expect(overlay()).not.toBeNull()
    vi.advanceTimersByTime(1)
    await done
    expect(resolved).toBe(true)
    expect(overlay()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('con movimiento reducido: tarjeta estática, sin números, resuelve a 1500 ms', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { done } = open()
    let resolved = false
    void done.then(() => (resolved = true))
    vi.advanceTimersByTime(1400)
    expect(overlay()).not.toBeNull()
    expect(host.querySelector('.vs-count')).toBeNull()
    expect(overlay()!.textContent).not.toContain('¡YA!')
    vi.advanceTimersByTime(100)
    await done
    expect(resolved).toBe(true)
    expect(overlay()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancel() a mitad: sin overlay, sin timers y done no resuelve', async () => {
    const { done, cancel } = open()
    let resolved = false
    void done.then(() => (resolved = true))
    vi.advanceTimersByTime(1000)
    cancel()
    expect(overlay()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(resolved).toBe(false)
  })

  it('cancel() es idempotente y tras terminar no hace nada', async () => {
    const { done, cancel } = open()
    vi.advanceTimersByTime(3200)
    await done
    expect(() => {
      cancel()
      cancel()
    }).not.toThrow()
  })
})
