import { describe, expect, it } from 'vitest'
import {
  type Entrant, type SlotSeed, bracketSize, circuitFor, deadlineWinner, drawBracket, nextOf, roundName,
  roundsOf, slotId,
} from '../../src/core/tournament-bracket'
import { CIRCUIT_IDS } from '../../src/games/racing/tracks'

const NAMES = ['ana', 'beto', 'bea', 'mario', 'lola', 'nico', 'pepa', 'rita', 'sara', 'teo']

/** n inscritos ya en orden de cabeza de serie: el primero es el de más ELO. */
const field = (n: number): Entrant[] =>
  Array.from({ length: n }, (_, i) => ({ uid: NAMES[i] ?? `jugador${i + 1}`, elo: 1500 - i * 10, at: i }))

const round = (slots: SlotSeed[], r: number) => slots.filter((s) => s.round === r)
const pairs = (slots: SlotSeed[]) => round(slots, 0).map((s) => [s.seedA, s.seedB])

describe('tamaño, rondas e ids', () => {
  it('el cuadro es la siguiente potencia de 2', () => {
    expect([2, 3, 4, 5, 8, 9, 10, 16, 17].map(bracketSize)).toEqual([2, 4, 4, 8, 8, 16, 16, 16, 32])
    expect([2, 4, 8, 16, 32].map(roundsOf)).toEqual([1, 2, 3, 4, 5])
  })

  it('el ganador pasa a r<k+1>-<i/2>, como a si i es par y b si es impar', () => {
    expect(slotId(2, 1)).toBe('r2-1')
    expect(nextOf('r0-3', 4)).toEqual({ sid: 'r1-1', side: 'b' })
    expect(nextOf('r0-2', 4)).toEqual({ sid: 'r1-1', side: 'a' })
    expect(nextOf('r2-1', 4)).toEqual({ sid: 'r3-0', side: 'b' })
  })

  it('después de la final no hay nada', () => {
    expect(nextOf('r3-0', 4)).toBeNull()
    expect(nextOf('r0-0', 1)).toBeNull()
  })

  it('las rondas se nombran por su distancia a la final', () => {
    expect([0, 1, 2, 3].map((r) => roundName(r, 4))).toEqual(['Octavos', 'Cuartos', 'Semifinal', 'Final'])
    expect(roundName(0, 5)).toBe('Dieciseisavos')
    expect(roundName(0, 1)).toBe('Final')
  })
})

describe('drawBracket', () => {
  it('orden estándar de cabezas de serie en 8 y 16', () => {
    expect(pairs(drawBracket('t1', field(8)))).toEqual([[1, 8], [4, 5], [3, 6], [2, 7]])
    expect(pairs(drawBracket('t1', field(16)))).toEqual(
      [[1, 16], [8, 9], [5, 12], [4, 13], [3, 14], [6, 11], [7, 10], [2, 15]])
  })

  it('siembra por ELO y desempata por fecha de inscripción, sin tocar la lista', () => {
    const entrants: Entrant[] = [
      { uid: 'mario', elo: 1000, at: 5 }, { uid: 'ana', elo: 1200, at: 9 },
      { uid: 'bea', elo: 1000, at: 2 }, { uid: 'beto', elo: 1100, at: 1 },
    ]
    const slots = drawBracket('t1', entrants)
    expect(round(slots, 0).map((s) => [s.a, s.b])).toEqual([['ana', 'mario'], ['beto', 'bea']])
    expect(round(slots, 0).map((s) => [s.eloA, s.eloB])).toEqual([[1200, 1000], [1100, 1000]])
    expect(entrants.map((e) => e.uid)).toEqual(['mario', 'ana', 'bea', 'beto'])
  })

  it.each([2, 3, 5, 9, 10])('con %i inscritos: exenciones a los mejores y nadie repetido', (n) => {
    const slots = drawBracket('t1', field(n))
    const size = bracketSize(n)
    expect(slots).toHaveLength(size - 1)
    expect(new Set(slots.map((s) => s.sid)).size).toBe(size - 1)
    const first = round(slots, 0)
    const players = first.flatMap((s) => [s.a, s.b]).filter((u) => u !== null)
    expect(players.sort()).toEqual(field(n).map((e) => e.uid).sort())
    expect(first.every((s) => s.a !== null)).toBe(true)
    const byes = first.filter((s) => s.how === 'bye')
    expect(byes.map((s) => s.seedA).sort((x, y) => x! - y!)).toEqual(
      Array.from({ length: size - n }, (_, i) => i + 1))
    for (const s of byes) {
      expect(s.b).toBeNull()
      expect(s.winner).toBe(s.a)
    }
    for (const s of first.filter((s) => s.how === null)) {
      expect(s.b).not.toBeNull()
      expect(s.a).not.toBe(s.b)
      expect(s.winner).toBeNull()
    }
  })

  it.each([3, 5, 9, 10])('con %i inscritos: los exentos ya están en la segunda ronda', (n) => {
    const slots = drawBracket('t1', field(n))
    for (const s of round(slots, 1)) {
      expect(s.winner).toBeNull()
      expect(s.how).toBeNull()
      for (const [side, i] of [['a', s.index * 2], ['b', s.index * 2 + 1]] as const) {
        const from = round(slots, 0)[i]!
        const bye = from.how === 'bye'
        const seed = side === 'a' ? s.seedA : s.seedB
        const elo = side === 'a' ? s.eloA : s.eloB
        expect(s[side]).toBe(bye ? from.a : null)
        expect(seed).toBe(bye ? from.seedA : null)
        expect(elo).toBe(bye ? from.eloA : null)
      }
    }
    for (const s of slots.filter((s) => s.round >= 2)) {
      expect([s.a, s.b, s.seedA, s.seedB, s.eloA, s.eloB, s.winner, s.how]).toEqual(Array(8).fill(null))
    }
  })

  it('con 10 inscritos: 16 plazas, exentos 1–6 y cruces 8–9 y 7–10', () => {
    const first = round(drawBracket('t1', field(10)), 0)
    expect(first).toHaveLength(8)
    expect(first.filter((s) => s.how === 'bye').map((s) => s.seedA).sort()).toEqual([1, 2, 3, 4, 5, 6])
    expect(first.filter((s) => s.how === null).map((s) => [s.seedA, s.seedB])).toEqual([[8, 9], [7, 10]])
  })

  it('con 2 inscritos hay una sola ronda: la final en el GP Fernando Alonso', () => {
    expect(drawBracket('t1', field(2))).toEqual([{
      sid: 'r0-0', round: 0, index: 0, a: 'ana', b: 'beto', seedA: 1, seedB: 2, eloA: 1500, eloB: 1490,
      circuit: 'alonso', winner: null, how: null,
    }])
  })

  it('con 3, la cabeza 1 está exenta y colocada en la final', () => {
    const final = drawBracket('t1', field(3)).find((s) => s.sid === 'r1-0')!
    expect([final.a, final.seedA, final.b, final.circuit]).toEqual(['ana', 1, null, 'alonso'])
  })

  it('con menos de 2 inscritos no se sortea', () => {
    expect(() => drawBracket('t1', field(1))).toThrow()
  })
})

describe('circuitFor', () => {
  it('la final es siempre el GP Fernando Alonso', () => {
    expect(circuitFor('t1', 'r3-0', true)).toBe('alonso')
  })

  it('el resto es determinista y reparte los otros cuatro circuitos', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const id = circuitFor(`torneo${i}`, 'r0-0', false)
      expect(circuitFor(`torneo${i}`, 'r0-0', false)).toBe(id)
      seen.add(id)
    }
    expect([...seen].sort()).toEqual(CIRCUIT_IDS.filter((c) => c !== 'alonso').sort())
  })

  it('cada cruce del cuadro lleva su circuito', () => {
    const slots = drawBracket('t1', field(10))
    for (const s of slots) expect(s.circuit).toBe(circuitFor('t1', s.sid, s.sid === 'r3-0'))
    expect(slots.filter((s) => s.circuit === 'alonso').map((s) => s.sid)).toEqual(['r3-0'])
  })
})

describe('deadlineWinner', () => {
  const s = { a: 'ana', b: 'beto', seedA: 4, seedB: 5 }

  it('al vencer el plazo pasa el de más ELO', () => {
    expect(deadlineWinner({ ...s, eloA: 1200, eloB: 1100 })).toBe('ana')
    expect(deadlineWinner({ ...s, eloA: 1100, eloB: 1200 })).toBe('beto')
  })

  it('a igual ELO pasa la mejor cabeza de serie', () => {
    expect(deadlineWinner({ ...s, eloA: 1100, eloB: 1100 })).toBe('ana')
    expect(deadlineWinner({ ...s, eloA: 1100, eloB: 1100, seedA: 7, seedB: 2 })).toBe('beto')
  })
})
