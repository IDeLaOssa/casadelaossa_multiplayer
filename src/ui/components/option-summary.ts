import { getGame } from '../../games/registry'
import type { GameId, GameOptionChoice } from '../../core/contracts'

/** Valor elegido de la opción con tarjetas del juego (si la tiene), para enseñarlo en avisos y VS. */
export function cardsChoice(game: GameId, options: Record<string, string> | undefined): GameOptionChoice | null {
  const opt = getGame(game)?.options?.find((o) => o.display === 'cards')
  if (!opt) return null
  const value = options?.[opt.key] ?? opt.choices[0]?.value
  return opt.choices.find((c) => c.value === value) ?? null
}
