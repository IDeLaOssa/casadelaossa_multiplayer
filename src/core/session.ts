import type { InputSource, NetChannel, MatchResult, MatchSession } from './contracts'
import { getDefaultFirebase, type FirebaseHandles } from './firebase'
import { saveMatchStats } from './match-stats'
import { reportResult } from './matches'
import { setPlaying } from './presence'
import { wrapWithReactions, type Reactions } from './reactions'
import type { MatchDoc, Report, UserDoc } from './types'
import { ratingOf } from './users'
import { createFirestoreChannel } from '../net/firestore-channel'
import { createRealtimeChannel } from '../net/realtime-channel'

/** Construye la MatchSession que recibe el módulo de juego. */
export function createMatchSession(
  matchId: string,
  me: UserDoc,
  opponent: UserDoc,
  match: MatchDoc,
  mode: 'realtime' | 'turns',
  input: InputSource,
  onFinished: (r: MatchResult) => void,
  fb: FirebaseHandles = getDefaultFirebase(),
): MatchSession {
  const info = (u: UserDoc) => ({ uid: u.uid, name: u.name, avatar: u.avatar, elo: ratingOf(u, match.game).elo })
  const isHost = match.players[0] === me.uid
  let net: NetChannel
  let reactions: Reactions | undefined
  if (mode === 'realtime') {
    const wrapped = wrapWithReactions(createRealtimeChannel({ matchId, myUid: me.uid, oppUid: opponent.uid, isHost, fb }))
    net = wrapped.net
    reactions = wrapped.reactions
  } else {
    net = createFirestoreChannel(matchId, me.uid, fb)
  }
  let finished = false

  return {
    matchId,
    me: info(me),
    opponent: info(opponent),
    isHost,
    options: match.options,
    net,
    input,
    ...(reactions ? { reactions } : {}),
    finish(result) {
      if (finished) return
      finished = true
      const report: Report = {
        winner: result.winner === 'me' ? me.uid : result.winner === 'opponent' ? opponent.uid : 'draw',
        reason: result.reason ?? 'normal',
      }
      if (result.score !== undefined) report.score = result.score
      // Las estadísticas son solo locales: van a sessionStorage, nunca al reporte.
      if (result.stats) saveMatchStats(matchId, result.stats)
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
