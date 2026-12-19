import { describe, expect, it } from 'vitest'
import { createAhStats } from '../../../src/games/airhockey/stats'

type Rows = ReturnType<ReturnType<typeof createAhStats>['rows']>['rows']
const row = (rows: Rows, label: string) => rows.find((r) => r.label === label)!

describe('estadísticas del air hockey', () => {
  it('Goles, Golpes y Velocidad máx. desde mi perspectiva', () => {
    const st = createAhStats('guest')
    st.hit('guest', 400)
    st.hit('guest', 812.4)
    st.hit('host', 300)
    const { rows } = st.rows({ host: 1, guest: 2 })
    expect(rows.map((r) => r.label)).toEqual(['Goles', 'Golpes', 'Velocidad máx.'])
    expect(row(rows, 'Goles')).toMatchObject({ me: '2', opp: '1' })
    expect(row(rows, 'Golpes')).toMatchObject({ me: '2', opp: '1' })
    expect(row(rows, 'Velocidad máx.')).toMatchObject({ me: '812 u/s', opp: '300 u/s' })
  })

  it('sin golpes, ceros', () => {
    const { rows } = createAhStats('host').rows({ host: 0, guest: 0 })
    expect(row(rows, 'Golpes')).toMatchObject({ me: '0', opp: '0' })
    expect(row(rows, 'Velocidad máx.')).toMatchObject({ me: '0 u/s', opp: '0 u/s' })
  })

  it('un gol cuenta como golpe aunque no se viera (tras recargar)', () => {
    const { rows } = createAhStats('host').rows({ host: 7, guest: 3 })
    expect(row(rows, 'Golpes')).toMatchObject({ me: '7', opp: '3' })
  })
})
