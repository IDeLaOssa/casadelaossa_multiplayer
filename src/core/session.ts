import type { InputSource, MatchResult, MatchSession } from './contracts'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { reportResult } from './matches'
import { setPlaying } from './presence'
import type { MatchDoc, Report, UserDoc } from './types'
import { ratingOf } from './users'
import { createFirestoreChannel } from '../net/firestore-channel'

/** Construye la MatchSession que recibe el módulo de juego. */
export function createMatchSession(
  matchId: string,
  me: UserDoc,
  opponent: UserDoc,
  match: MatchDoc,
  input: InputSource,
  onFinished: (r: MatchResult) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): MatchSession {
  const info = (u: UserDoc) => ({ uid: u.uid, name: u.name, avatar: u.avatar, elo: ratingOf(u, match.game).elo })
  const net = createFirestoreChannel(matchId, me.uid, fb)
  let finished = false

  return {
    matchId,
    me: info(me),
    opponent: info(opponent),
    isHost: match.players[0] === me.uid,
    options: match.options,
    net,
    input,
    finish(result) {
      if (finished) return
      finished = true
      const report: Report = {
        winner: result.winner === 'me' ? me.uid : result.winner === 'opponent' ? opponent.uid : 'draw',
        reason: result.reason ?? 'normal',
      }
      if (result.score !== undefined) report.score = result.score
      void (async () => {
        try {
          await reportResult(matchId, report, fb)
        } catch (e) {
          console.error('partida: no se pudo reportar el resultado', e)
        }
        try {
          await setPlaying(me.uid, false, fb)
        } catch (e) {
          console.error('partida: no se pudo actualizar la presencia', e)
        }
        onFinished(result)
      })()
    },
  }
}
