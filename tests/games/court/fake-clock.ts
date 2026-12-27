/** Reloj de mentira para los bucles de entrenamiento: `run(ms)` avanza de tick en tick (60 Hz). */
export function fakeClock() {
  let now = 0
  const fns = new Set<() => void>()
  return {
    now: () => now,
    every(_ms: number, fn: () => void) {
      fns.add(fn)
      return () => void fns.delete(fn)
    },
    run(ms: number) {
      const ticks = Math.round(ms / (1000 / 60))
      for (let i = 0; i < ticks; i++) {
        now += 1000 / 60
        for (const fn of [...fns]) fn()
      }
    },
    listeners: () => fns.size,
  }
}

/** Entrada de mentira: `set` cambia lo que se lee. */
export function fakeInput() {
  const v: Record<string, number> = {}
  return {
    set: (a: string, n: number) => (v[a] = n),
    input: { get: (a: string) => v[a] ?? 0, hasPointer: () => v.pointer === 1, destroy() {} },
  }
}
