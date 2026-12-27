import type { Timestamp } from 'firebase/firestore'
import type { GameId } from './contracts'
import type { CircuitId } from '../games/racing/tracks'

export type Avatar = {
  skin: 0 | 1 | 2 | 3 | 4 | 5
  hair: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13
  hairColor: string
  shirt: string
  shorts: string
  number: number // 0–99
  shoes: 0 | 1 | 2 | 3
}

export type Rating = { elo: number; games: number; wins: number; losses: number; draws: number }

export type UserDoc = {
  uid: string
  name: string
  photoURL: string | null
  avatar: Avatar | null
  ratings: Partial<Record<GameId, Rating>>
  lastMatchId: string | null
  createdAt: Timestamp
}

export type ChallengeDoc = {
  from: string
  to: string
  game: GameId
  options: Record<string, string>
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled'
  matchId: string | null
  createdAt: Timestamp
  expiresAt: Timestamp
}

export type Report = {
  winner: string | 'draw'
  reason: 'normal' | 'abandon' | 'timeout' | 'resign'
  score?: string
}

export type MatchDoc = {
  game: GameId
  players: [hostUid: string, guestUid: string]
  options: Record<string, string>
  challengeId: string
  status: 'active' | 'finished' | 'disputed' | 'applied' | 'annulled'
  reports: Record<string, Report>
  eloDelta: Record<string, number> | null
  /** Solo en disputas resueltas por el admin: uid del ganador o 'draw'. */
  resolution?: string
  createdAt: Timestamp
  finishedAt: Timestamp | null
}

// ---------- Torneo de carreras ----------

export type TournamentStatus = 'signup' | 'running' | 'finished' | 'cancelled'

export type TournamentDoc = {
  name: string
  game: 'racing'
  status: TournamentStatus
  createdBy: string
  createdAt: Timestamp
  /** Fin orientativo de la inscripción: el admin la cierra a mano. */
  signupUntil: Timestamp
  roundDays: number
  /** Plazas del cuadro (potencia de 2); null hasta el sorteo. */
  size: number | null
  champion: string | null
  /** Cuando se decide la final o se cancela. */
  finishedAt: Timestamp | null
}

/** tournaments/{tid}/entries/{uid} */
export type EntryDoc = { uid: string; at: Timestamp }

export type SlotHow = 'race' | 'deadline' | 'admin' | 'bye'

/** tournaments/{tid}/slots/{sid}, con sid = r<ronda>-<índice>. */
export type SlotDoc = {
  round: number
  index: number
  a: string | null
  b: string | null
  seedA: number | null
  seedB: number | null
  /** ELO de carreras al sortear (para el plazo). */
  eloA: number | null
  eloB: number | null
  /** Sorteado al crear el cuadro; no se recalcula nunca. */
  circuit: CircuitId
  /** Cuando quedan definidos los dos jugadores. */
  startedAt: Timestamp | null
  deadline: Timestamp | null
  winner: string | null
  how: SlotHow | null
  /** Última partida del cruce anotada al aceptar el reto. */
  matchId: string | null
}
