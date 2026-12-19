import { describe, expect, it } from 'vitest'
import { createBcStats } from '../../../src/games/basketball/stats'

type Rows = ReturnType<ReturnType<typeof createBcStats>['rows']>['rows']
const row = (rows: Rows, label: string) => rows.find((r) => r.label === label)!

describe('estadísticas del baloncesto', () => {
  it('Puntos, Tiros, Acierto y Triples desde mi perspectiva', () => {
    const st = createBcStats('guest')
    st.shot('guest')
    st.shot('guest')
    st.basket('guest', 3)
    st.shot('host')
    const { rows } = st.rows({ host: 0, guest: 3 })
    expect(rows.map((r) => r.label)).toEqual(['Puntos', 'Tiros', 'Acierto', 'Triples'])
    expect(row(rows, 'Puntos')).toMatchObject({ me: '3', opp: '0' })
    expect(row(rows, 'Tiros')).toMatchObject({ me: '2', opp: '1' })
    expect(row(rows, 'Acierto')).toMatchObject({ me: '50 %', opp: '0 %' })
    expect(row(rows, 'Triples')).toMatchObject({ me: '1', opp: '0' })
  })

  it('una canasta cuenta como tiro aunque no se viera soltar (nunca más canastas que tiros)', () => {
    const st = createBcStats('host')
    st.basket('host', 2)
    st.basket('host', 2)
    const { rows } = st.rows({ host: 4, guest: 0 })
    expect(row(rows, 'Tiros')).toMatchObject({ me: '2', opp: '0' })
    expect(row(rows, 'Acierto')).toMatchObject({ me: '100 %', opp: '—' })
  })

  it('sin tiros el acierto es «—»', () => {
    const { rows } = createBcStats('host').rows({ host: 0, guest: 0 })
    expect(row(rows, 'Acierto')).toMatchObject({ me: '—', opp: '—' })
  })
})
