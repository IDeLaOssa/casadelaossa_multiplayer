import type { Timestamp } from 'firebase/firestore'
import type { GameId } from './contracts'

export type Avatar = {
  skin: 0 | 1 | 2 | 3 | 4 | 5
  hair: 0 | 1 | 2 | 3 | 4 | 5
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
