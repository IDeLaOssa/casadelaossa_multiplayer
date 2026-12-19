import { describe, expect, it } from 'vitest'
import { createFsStats } from '../../../src/games/futsal/stats'

const row = (s: ReturnType<ReturnType<typeof createFsStats>['rows']>['rows'], label: string) => s.find((r) => r.label === label)!

describe('estadísticas del fútbol sala', () => {
  it('Goles, Tiros y Posesión desde mi perspectiva', () => {
    const st = createFsStats('guest')
    st.shot('guest')
    st.shot('guest')
    st.shot('host')
    st.hold('guest', 3000)
    st.hold('host', 1000)
    st.hold(null, 5000)
    const { rows } = st.rows({ host: 0, guest: 1 })
    expect(rows.map((r) => r.label)).toEqual(['Goles', 'Tiros', 'Posesión'])
    expect(row(rows, 'Goles')).toMatchObject({ me: '1', opp: '0' })
    expect(row(rows, 'Tiros')).toMatchObject({ me: '2', opp: '1' })
    expect(row(rows, 'Posesión')).toMatchObject({ me: '75 %', opp: '25 %' })
  })

  it('la posesión de los dos suma 100 % aunque el reparto redondee', () => {
    const st = createFsStats('host')
    st.hold('host', 1)
    st.hold('guest', 2)
    const p = row(st.rows({ host: 0, guest: 0 }).rows, 'Posesión')
    expect(parseInt(p.me) + parseInt(p.opp)).toBe(100)
  })

  it('tras recargar (sin tiros medidos) un gol sigue contando como tiro y sin posesión sale «—»', () => {
    const st = createFsStats('host')
    const { rows } = st.rows({ host: 2, guest: 1 })
    expect(row(rows, 'Tiros')).toMatchObject({ me: '2', opp: '1' })
    expect(row(rows, 'Posesión')).toMatchObject({ me: '—', opp: '—' })
  })
})
