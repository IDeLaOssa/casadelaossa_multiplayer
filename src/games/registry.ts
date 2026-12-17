import type { GameId, GameModule } from '../core/contracts'
import { airhockeyModule } from './airhockey'
import { basketballModule } from './basketball'
import { chessModule } from './chess'
import { futsalModule } from './futsal'

/** Juegos disponibles en la web. */
export const games: GameModule[] = [chessModule, futsalModule, basketballModule, airhockeyModule]

export function getGame(id: GameId): GameModule | undefined {
  return games.find((g) => g.id === id)
}
