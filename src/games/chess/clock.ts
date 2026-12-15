export type Clocks = { white: number; black: number }

/**
 * Relojes tras una serie de jugadas. `spents` alterna blancas, negras… y cada
 * valor es lo que el que movió gastó en esa jugada medido en su propio cliente.
 */
export function clockAfter(spents: number[], initialMs: number, incrementMs: number): Clocks {
  const c: Clocks = { white: initialMs, black: initialMs }
  spents.forEach((spent, i) => {
    const side = i % 2 === 0 ? 'white' : 'black'
    c[side] = c[side] - spent + incrementMs
  })
  return c
}

/** Formato m:ss (o s.d por debajo de 10 s). */
export function formatClock(ms: number): string {
  const v = Math.max(0, ms)
  if (v < 10_000) return (Math.floor(v / 100) / 10).toFixed(1)
  const total = Math.ceil(v / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
