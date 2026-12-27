import type { Reactions } from './reactions'
import type { Avatar } from './types'

export type GameId = 'chess' | 'futsal' | 'basketball' | 'racing' | 'airhockey' | 'billiards' | 'cardsoccer'

export type InputAction = 'moveX' | 'moveY' | 'aimX' | 'aimY' | 'action1' | 'action2' | 'dribble' | 'steal'

export interface InputSource {
  /** -1..1 o 0/1; aimX/aimY en px del contenedor */
  get(a: InputAction): number
  /** false mientras no ha llegado ningún puntero (aimX/aimY aún no significan nada). Sin el método, se supone que sí. */
  hasPointer?(): boolean
  destroy(): void
}

export interface NetChannel {
  send(data: unknown): void
  onMessage(cb: (data: unknown, from: 'me' | 'opponent') => void): () => void
  history(): Promise<unknown[]>
  /** Transporte en uso (solo informativo; los canales de acción lo exponen). */
  transport?(): 'p2p' | 'relay' | 'store'
  /** Con transporte 'p2p': 'turn' si el canal pasa por el servidor TURN (solo informativo). */
  route?(): 'direct' | 'turn' | null
  close(): void
}

export type PlayerInfo = { uid: string; name: string; avatar: Avatar | null; elo: number }

export type GameOptionChoice = {
  value: string
  label: string
  detail?: string
  /** Miniatura para las opciones con tarjetas (`animate`/`px` los pide quien la pinta). */
  preview?: (opts?: { animate?: boolean; px?: number }) => HTMLElement
}
export type GameOption = {
  key: string
  label: string
  choices: GameOptionChoice[]
  /** `cards`: fila de tarjetas con miniatura en vez de desplegable. */
  display?: 'select' | 'cards'
  /** Se resume en avisos y VS (p. ej. el ritmo del ajedrez); las de tarjetas ya se enseñan. */
  summary?: boolean
}

/** Estadísticas de la partida desde mi perspectiva (valores ya formateados). Solo locales. */
export type MatchStats = { rows: { label: string; me: string; opp: string }[] }

export type MatchResult = {
  winner: 'me' | 'opponent' | 'draw'
  score?: string
  reason?: 'normal' | 'abandon' | 'timeout' | 'resign'
  stats?: MatchStats
}

export interface MatchSession {
  matchId: string
  me: PlayerInfo
  opponent: PlayerInfo
  isHost: boolean
  options: Record<string, string>
  net: NetChannel
  input: InputSource
  /** Reacciones con emojis: solo en los juegos en tiempo real. */
  reactions?: Reactions
  finish(result: MatchResult): void
}

/** Entrenamiento en solitario: sin red, sin partida, sin ELO. */
export type PracticeSession = {
  me: PlayerInfo
  input: InputSource
  options: Record<string, string>
  /** Vuelve a «Jugar». */
  exit(): void
}

export interface GameInstance {
  destroy(): void
}

export interface GameModule {
  id: GameId
  name: string
  mode: 'realtime' | 'turns'
  options?: GameOption[]
  /** Concreta las opciones de la partida (p. ej. «al azar» con una semilla del `matchId`); igual en los dos navegadores. */
  resolveOptions?(options: Record<string, string>, matchId: string): Record<string, string>
  /** Precarga opcional de lo que el juego carga de forma diferida (se llama al entrar en la partida, antes del VS). */
  preload?(): Promise<unknown>
  mount(container: HTMLElement, session: MatchSession): GameInstance
  /** Entrenamiento en solitario, con el mismo campo, mandos y física que la partida. */
  practice?(container: HTMLElement, session: PracticeSession): GameInstance
  /** El juego ocupa toda la pantalla, con el marcador y los mandos encima (sin cabecera ni tarjetas). */
  immersive?: boolean
  /**
   * ¿Cuadra el marcador `score` (de `session.finish`, anfitrión primero) con que gane `winner`?
   * Lo usa la pantalla de partida para ofrecer confirmar el final que registró el rival. Sin él,
   * el marcador es de goles «n-n» (`goalsScoreFits`).
   */
  checkScore?(score: string, winner: 'host' | 'guest'): boolean
}
