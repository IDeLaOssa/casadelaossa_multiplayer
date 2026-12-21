/** Ritmos de la partida de ajedrez (viajan en `options.time`). */
export type TimeControl = { id: string; label: string; initialMs: number; incrementMs: number }

/** El primero es el valor por defecto (el de siempre). */
export const TIME_CONTROLS: TimeControl[] = [
  { id: '5+3', label: '5+3 · el de siempre', initialMs: 300_000, incrementMs: 3_000 },
  { id: '1+1', label: 'Bala 1+1', initialMs: 60_000, incrementMs: 1_000 },
  { id: '3+2', label: 'Blitz 3+2', initialMs: 180_000, incrementMs: 2_000 },
  { id: '10+5', label: 'Rápida 10+5', initialMs: 600_000, incrementMs: 5_000 },
]

/** Ritmo de unas opciones; sin valor (partidas antiguas) o desconocido, 5+3. */
export function resolveTimeControl(options?: Record<string, string>): TimeControl {
  return TIME_CONTROLS.find((t) => t.id === options?.time) ?? TIME_CONTROLS[0]!
}
