import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ constraints: [] as string[], emit: null as null | ((snap: unknown) => void) }))
vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return {
    ...actual,
    collection: () => ({}),
    where: (field: string, op: string, value: string) => `where ${field} ${op} ${value}`,
    orderBy: (field: string) => `orderBy ${field}`,
    limit: (n: number) => `limit ${n}`,
    query: (_ref: unknown, ...constraints: string[]) => {
      h.constraints = constraints
      return {}
    },
    onSnapshot: (_q: unknown, cb: (snap: unknown) => void) => {
      h.emit = cb
      return () => {}
    },
  }
})

import type { FirebaseHandles } from '../../src/core/firebase'
import { watchLatestChampion } from '../../src/core/tournaments'

const done = (champion: string, finishedAt: number | null) => ({
  data: () => ({ champion, finishedAt: finishedAt === null ? null : { toMillis: () => finishedAt } }),
})

describe('watchLatestChampion', () => {
  const watch = (): (string | null)[] => {
    const seen: (string | null)[] = []
    watchLatestChampion((c) => seen.push(c), {} as FirebaseHandles)
    return seen
  }

  it('consulta de un solo campo: no necesita índice compuesto', () => {
    watch()
    expect(h.constraints).toEqual(['where status == finished'])
  })

  it('de varios torneos terminados gana el más reciente, lleguen como lleguen', () => {
    const seen = watch()
    h.emit!({ docs: [done('ana', 200), done('beto', 300), done('bea', 100)] })
    expect(seen).toEqual(['beto'])
  })

  it('el que se acaba de terminar (hora del servidor aún pendiente) es el más reciente', () => {
    const seen = watch()
    h.emit!({ docs: [done('ana', 200), done('beto', null)] })
    expect(seen).toEqual(['beto'])
  })

  it('sin torneos terminados no hay campeón', () => {
    const seen = watch()
    h.emit!({ docs: [] })
    expect(seen).toEqual([null])
  })
})
