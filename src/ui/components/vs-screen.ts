import type { GameId } from '../../core/contracts'
import type { MatchDoc, UserDoc } from '../../core/types'
import { ratingOf } from '../../core/users'
import { avatarCanvas } from '../avatar-canvas'
import { watchChampion, withTrophy } from '../champion'
import { gameIcon } from './game-icon'
import { avatarThumb } from './avatar-thumb'
import { gameName } from '../catalog'
import { shownChoice } from './option-summary'
import { h } from '../dom'
import { prefersReducedMotion } from '../motion'
import { h2hLine } from './h2h-line'

/** El VS solo aparece si la partida se creó hace menos de esto. */
export const VS_WINDOW_MS = 20_000
export const VS_KEY = (matchId: string): string => 'vs-visto:' + matchId

const ENTRANCE_MS = 600
const COUNT_MS = 700
const GO_MS = 500
const STATIC_MS = 1500

/** ¿Toca enseñar el VS? Partida recién creada y aún no vista en esta pestaña. */
export function shouldShowVs(matchId: string, createdAtMs: number | null, now: number, storage: Pick<Storage, 'getItem'>): boolean {
  if (createdAtMs === null || now - createdAtMs >= VS_WINDOW_MS) return false
  try {
    return storage.getItem(VS_KEY(matchId)) === null
  } catch {
    return true // almacenamiento bloqueado: mejor enseñarlo que perder la animación
  }
}

export function markVsSeen(matchId: string, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(VS_KEY(matchId), '1')
  } catch {
    // Sin almacenamiento no se puede recordar; no es grave.
  }
}

function side(u: UserDoc, game: GameId, cls: 'me' | 'opp'): HTMLElement {
  return h(
    'div',
    { class: `vs-side vs-${cls}` },
    u.avatar ? avatarCanvas(u.avatar, 160) : avatarThumb(u, 120),
    h('span', { class: 'vs-name' }, u.name),
    h('span', { class: 'vs-elo' }, `${ratingOf(u, game).elo} ELO`),
  )
}

/**
 * Pantalla completa «A VS B» con cuenta atrás 3-2-1-¡YA!. `done` se resuelve al
 * terminar y el overlay se quita solo. `cancel()` deja todo limpio (sin timers
 * ni overlay) y `done` no se resuelve nunca.
 */
export function showVs(host: HTMLElement, p: { me: UserDoc; opp: UserDoc; game: GameId; options?: Record<string, string>; loadMatches?: (uid: string) => Promise<MatchDoc[]> }): { done: Promise<void>; cancel: () => void } {
  const reduced = prefersReducedMotion()
  const count = h('span', { class: 'vs-count' })
  const picked = shownChoice(p.game, p.options)
  const overlay = h(
    'div',
    { class: `vs-screen${reduced ? ' is-static' : ''}`, role: 'status' },
    h('div', { class: 'vs-game' }, gameIcon(p.game, 40), h('span', {}, gameName(p.game))),
    picked ? h('div', { class: 'vs-option' }, picked.preview?.({ animate: !reduced, px: 96 }), h('span', {}, picked.label)) : null,
    h('div', { class: 'vs-row' }, side(p.me, p.game, 'me'), h('span', { class: 'vs-badge' }, 'VS'), side(p.opp, p.game, 'opp')),
    h('div', { class: 'vs-h2h' }, h2hLine({ me: p.me.uid, opp: p.opp.uid, game: p.game, load: p.loadMatches })),
    reduced ? null : count,
  )
  host.append(overlay)
  const names = overlay.querySelectorAll('.vs-name')
  const unChampion = watchChampion((c) => {
    ;[p.me, p.opp].forEach((u, i) => (names[i]!.textContent = withTrophy(u.name, u.uid, c)))
  })

  let timer: ReturnType<typeof setTimeout> | null = null
  let finished = false
  let resolveDone: () => void = () => {}
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    finished = true
    unChampion()
    overlay.remove()
  }

  // Cada paso: lo que se enseña y cuánto dura antes del siguiente.
  const steps: Array<{ text: string; ms: number }> = reduced
    ? [{ text: '', ms: STATIC_MS }]
    : [
        { text: '', ms: ENTRANCE_MS },
        { text: '3', ms: COUNT_MS },
        { text: '2', ms: COUNT_MS },
        { text: '1', ms: COUNT_MS },
        { text: '¡YA!', ms: GO_MS },
      ]
  const run = (i: number): void => {
    if (finished) return
    const step = steps[i]
    if (!step) {
      stop()
      resolveDone()
      return
    }
    count.textContent = step.text
    // Reinicia la animación del número en cada paso.
    count.classList.remove('is-pop')
    void count.offsetWidth
    if (step.text) count.classList.add('is-pop')
    timer = setTimeout(() => run(i + 1), step.ms)
  }
  run(0)

  return { done, cancel: stop }
}
