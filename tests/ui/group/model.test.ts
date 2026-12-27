import { describe, expect, it } from 'vitest'
import type { MatchDoc, UserDoc } from '../../../src/core/types'
import {
  bannerText,
  bestGame,
  captainOf,
  crew,
  dayLabel,
  duelText,
  pairsInPlay,
  rankingRows,
  timeBand,
  weekStreaks,
} from '../../../src/ui/group/model'

const rating = (elo: number, games = 5) => ({ elo, games, wins: 3, losses: 2, draws: 0 })
const u = (uid: string, elo?: number): UserDoc =>
  ({ uid, name: uid, avatar: null, ratings: elo === undefined ? {} : { chess: rating(elo) } }) as unknown as UserDoc
const ts = (n: number) => ({ toMillis: () => n }) as never
const NOW = 1_800_000_000_000
const active = (a: string, b: string, game = 'chess', at = NOW - 60_000) =>
  ({ game, players: [a, b], status: 'active', reports: {}, createdAt: ts(at) }) as unknown as MatchDoc
const won = (w: string, l: string, at: number) =>
  ({
    id: `${w}${at}`,
    game: 'chess',
    players: [w, l],
    status: 'applied',
    reports: { [w]: { winner: w, reason: 'normal' }, [l]: { winner: w, reason: 'normal' } },
    eloDelta: { [w]: 10, [l]: -10 },
    finishedAt: ts(at),
  }) as never

describe('partidas viejas', () => {
  const presence = { a: 'playing', b: 'playing' } as const
  const hours = (n: number) => NOW - n * 3_600_000

  it('una partida de hace más de 3 h no empareja; una de hace 2 h, sí', () => {
    expect(pairsInPlay([active('a', 'b', 'chess', hours(4))], presence, 'me', NOW)).toEqual([])
    expect(pairsInPlay([active('a', 'b', 'chess', hours(2))], presence, 'me', NOW)).toHaveLength(1)
  })

  it('recién creada (sin fecha del servidor todavía) sí empareja', () => {
    const fresh = { ...active('a', 'b'), createdAt: null } as never
    expect(pairsInPlay([fresh], presence, 'me', NOW)).toHaveLength(1)
  })
})

describe('timeBand', () => {
  it('día 8–18, atardecer 18–21, noche 21–7, amanecer 7–8', () => {
    const bands = Array.from({ length: 24 }, (_, h) => timeBand(h))
    expect(bands.slice(0, 7)).toEqual(Array(7).fill('night'))
    expect(bands[7]).toBe('dawn')
    expect(bands.slice(8, 18)).toEqual(Array(10).fill('day'))
    expect(bands.slice(18, 21)).toEqual(Array(3).fill('dusk'))
    expect(bands.slice(21)).toEqual(Array(3).fill('night'))
  })
})

describe('parejas en juego', () => {
  const presence = { a: 'playing', b: 'playing', c: 'playing', d: 'offline', me: 'playing', e: 'playing' } as const

  it('solo con los dos jugando; una partida colgada con alguien ausente no cuenta', () => {
    expect(pairsInPlay([active('a', 'b', 'racing'), active('c', 'd')], presence, 'me', NOW)).toEqual([{ uids: ['a', 'b'], game: 'racing' }])
  })

  it('cada persona una sola vez (la partida más nueva) y yo no salgo en pareja', () => {
    const list = [active('a', 'b', 'chess', NOW - 60_000 + 1), active('a', 'c', 'futsal', NOW - 60_000 + 2), active('me', 'e', 'chess', NOW - 60_000 + 3)]
    expect(pairsInPlay(list, presence, 'me', NOW)).toEqual([{ uids: ['a', 'c'], game: 'futsal' }])
  })

  it('crew: libres, ausentes y jugando (en pareja, o solos si no se encuentra la partida)', () => {
    const users = ['me', 'a', 'b', 'c', 'd', 'z'].map((x) => u(x))
    const out = crew(users, { ...presence, z: 'online' }, 'me', [active('a', 'b')], NOW)
    expect(out.free).toEqual(['z'])
    expect(out.away).toEqual(['d'])
    expect(out.playing).toEqual([
      { uids: ['a', 'b'], game: 'chess' },
      { uids: ['c'], game: null },
    ])
  })
})

describe('cartel', () => {
  const t = (free: string[], playing: string[] = [], busy = false) => bannerText({ busy, free, playing })
  it('nadie más: invita a entrenar', () => {
    expect(t([])).toEqual({ text: 'Ahora no hay nadie más. Entrena mientras llega alguien', train: true })
  })
  it('personas libres', () => {
    expect(t(['Jon']).text).toBe('Jon está libre. Toca para retar')
    expect(t(['Eleder', 'Jon']).text).toBe('Eleder y Jon están libres. Toca para retar')
    expect(t(['A', 'B', 'C']).text).toBe('A, B y C están libres. Toca para retar')
    expect(t(['A', 'B', 'C', 'D', 'E']).text).toBe('5 personas libres. Toca para retar')
    expect(t(['Jon'], ['Unai']).train).toBe(false)
  })
  it('con partida mía a medias', () => {
    expect(t(['Jon'], [], true).text).toBe('Termina tu partida para poder retar')
  })
  it('solo gente jugando', () => {
    expect(t([], ['Jon']).text).toBe('Jon está jugando')
    expect(t([], ['Jon', 'Unai']).text).toBe('Jon y Unai están jugando')
    expect(t([], ['a', 'b', 'c', 'd']).text).toBe('4 personas están jugando')
  })
})

describe('ficha', () => {
  it('cara a cara', () => {
    expect(duelText(undefined)).toBe('Aún no habéis jugado')
    expect(duelText({ wins: 7, losses: 3, draws: 0 })).toBe('Le ganas 7 a 3')
    expect(duelText({ wins: 3, losses: 7, draws: 2 })).toBe('Te gana 7 a 3 (2 en tablas)')
    expect(duelText({ wins: 4, losses: 4, draws: 1 })).toBe('Vais igualados a 4 (1 en tablas)')
    expect(duelText({ wins: 0, losses: 0, draws: 1 })).toBe('Vais igualados a 0 (1 en tablas)')
  })
  it('mejor juego: el de más ELO entre los que ha jugado', () => {
    expect(bestGame({})).toBeNull()
    expect(bestGame({ chess: rating(1300), racing: rating(1400, 0), futsal: rating(1310, 1) })).toEqual({ id: 'futsal', elo: 1310 })
  })
})

describe('quién manda', () => {
  it('capitán: n.º 1 global con ELO', () => {
    expect(captainOf([u('a', 1200), u('b', 1300), u('c')])).toBe('b')
    expect(captainOf([u('c')])).toBeNull()
  })
  it('rachas de 3 o más', () => {
    const list = [won('a', 'b', 1), won('a', 'c', 2), won('a', 'b', 3), won('c', 'b', 4), won('c', 'b', 5)]
    expect([...weekStreaks(list)]).toEqual([['a', 3]])
  })
  it('clasificación: las primeras posiciones y mi fila si no entro', () => {
    const users = [u('a', 1500), u('b', 1400), u('c', 1300), u('d', 1200), u('me', 1100), u('x')]
    expect(rankingRows(users, 'me', 3).map((r) => [r.pos, r.uid])).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
      [5, 'me'],
    ])
    expect(rankingRows(users, 'a', 3)).toHaveLength(3)
    expect(rankingRows([u('me')], 'me', 3)).toEqual([])
  })
  it('día de un partido', () => {
    const now = new Date(2026, 11, 27, 10).getTime()
    expect(dayLabel(new Date(2026, 11, 27, 0, 5).getTime(), now)).toBe('hoy')
    expect(dayLabel(new Date(2026, 11, 26, 23).getTime(), now)).toBe('ayer')
    expect(dayLabel(new Date(2026, 11, 25, 12).getTime(), now)).toBe('vie')
  })
})
