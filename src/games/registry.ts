import type { GameId, GameModule } from '../core/contracts'
import { chessModule } from './chess'

/** Juegos disponibles en la web. */
export const games: GameModule[] = [chessModule]

export function getGame(id: GameId): GameModule | undefined {
  return games.find((g) => g.id === id)
}
