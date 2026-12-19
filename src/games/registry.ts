import type { GameId, GameModule } from '../core/contracts'
import { airhockeyModule } from './airhockey'
import { basketballModule } from './basketball'
import { chessModule } from './chess'
import { futsalModule } from './futsal'
import { racingModule } from './racing'

/** Juegos disponibles en la web. */
export const games: GameModule[] = [chessModule, futsalModule, basketballModule, racingModule, airhockeyModule]

export function getGame(id: GameId): GameModule | undefined {
  return games.find((g) => g.id === id)
}
