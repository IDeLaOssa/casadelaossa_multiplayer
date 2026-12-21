import { getGame } from '../../games/registry'
import type { GameId, GameOptionChoice } from '../../core/contracts'

/**
 * Valor elegido de la opción que se enseña en avisos y VS: la de tarjetas del juego
 * (circuito) o, si no hay, la primera con desplegable (ritmo del ajedrez).
 */
export function shownChoice(game: GameId, options: Record<string, string> | undefined): GameOptionChoice | null {
  const all = getGame(game)?.options
  const opt = all?.find((o) => o.display === 'cards') ?? all?.find((o) => o.display === 'select' || !o.display)
  if (!opt) return null
  const value = options?.[opt.key] ?? opt.choices[0]?.value
  return opt.choices.find((c) => c.value === value) ?? null
}
