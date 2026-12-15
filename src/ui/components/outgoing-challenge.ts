import { CHALLENGE_TTL_MS, cancelChallenge, sendChallenge, watchOutgoing } from '../../core/challenges'
import type { GameId } from '../../core/contracts'
import type { UserDoc } from '../../core/types'
import { getGame } from '../../games/registry'
import { GAME_CATALOG, challengeErrorMessage, gameName } from '../catalog'
import { h } from '../dom'
import { routeHash, navigate } from '../router'
import { openModal, type Modal } from './modal'

export type ChallengeFlowParams = {
  me: string
  opponent: Pick<UserDoc, 'uid' | 'name'>
  /** Con juego (revancha) se envía directamente; sin él, primero se elige. */
  game?: GameId
  options?: Record<string, string>
}

/**
 * Retar a un amigo: elegir juego y opciones → enviar → "Esperando respuesta…
 * (30 s)" con Cancelar. Al aceptarlo, va a la partida. Devuelve la función que
 * lo cierra (retirando el reto si seguía pendiente).
 */
export function startChallengeFlow(p: ChallengeFlowParams): () => void {
  let disposed = false
  let modal: Modal | null = null
  let challengeId: string | null = null
  let pending = false
  let unwatch: (() => void) | null = null
  let ticker: ReturnType<typeof setInterval> | null = null

  const stop = (): void => {
    unwatch?.()
    unwatch = null
    if (ticker) clearInterval(ticker)
    ticker = null
  }
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    stop()
    if (pending && challengeId) void cancelChallenge(challengeId).catch(() => {})
    pending = false
    modal?.close()
  }
  modal = openModal(p.game ? 'Revancha' : `Retar a ${p.opponent.name}`, { onClose: dispose, className: 'challenge-modal' })
  const body = modal.body

  const finalMessage = (text: string): void => {
    stop()
    pending = false
    const close = h('button', { class: 'btn btn-primary', type: 'button' }, 'Cerrar')
    close.addEventListener('click', dispose)
    body.replaceChildren(h('p', { class: 'challenge-final', role: 'status' }, text), h('div', { class: 'row-actions' }, close))
    close.focus()
  }

  const wait = (game: GameId, expiresAt: number): void => {
    const count = h('span', { class: 'countdown' }, '30')
    const status = h('p', { class: 'waiting', role: 'status', 'aria-live': 'polite' }, 'Esperando respuesta… (', count, ' s)')
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cancelar')
    cancel.addEventListener('click', () => {
      cancel.disabled = true
      if (challengeId) void cancelChallenge(challengeId).catch(() => {})
      pending = false
      dispose()
    })
    body.replaceChildren(
      h('p', { class: 'lede' }, `${gameName(game)} contra ${p.opponent.name}.`),
      h('div', { class: 'waiting-ring', 'aria-hidden': 'true' }),
      status,
      h('div', { class: 'row-actions' }, cancel),
    )
    cancel.focus()
    const tick = (): void => {
      const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      count.textContent = String(left)
      if (left <= 0) finalMessage(`${p.opponent.name} no ha respondido a tiempo. El reto ha caducado.`)
    }
    tick()
    ticker = setInterval(tick, 250)
    let seen = false
    unwatch = watchOutgoing(p.me, (list) => {
      if (disposed || !pending) return
      const c = list.find((x) => x.id === challengeId)
      if (c) {
        seen = true
        expiresAt = c.expiresAt?.toMillis() ?? expiresAt
        if (c.status === 'accepted' && c.matchId) {
          pending = false
          const target = routeHash('match', { id: c.matchId })
          dispose()
          navigate(target)
        }
      } else if (seen) {
        finalMessage(
          Date.now() >= expiresAt ? `${p.opponent.name} no ha respondido a tiempo.` : `${p.opponent.name} ha rechazado el reto.`,
        )
      }
    })
  }

  const send = async (game: GameId, options: Record<string, string>, button?: HTMLButtonElement, status?: HTMLElement): Promise<void> => {
    if (button) button.disabled = true
    try {
      const id = await sendChallenge(p.opponent.uid, game, options)
      if (disposed) {
        void cancelChallenge(id).catch(() => {})
        return
      }
      challengeId = id
      pending = true
      wait(game, Date.now() + CHALLENGE_TTL_MS)
    } catch (err) {
      console.error('reto: no se pudo enviar', err)
      if (status) status.textContent = challengeErrorMessage(err)
      else finalMessage(`No se ha podido enviar el reto. ${challengeErrorMessage(err)}`)
      if (button) button.disabled = false
    }
  }

  if (p.game) {
    body.replaceChildren(h('p', { class: 'waiting' }, 'Enviando reto…'))
    void send(p.game, p.options ?? {})
    return dispose
  }

  // ---- elegir juego y opciones ----
  const form = h('form', { class: 'challenge-form' })
  const optionsBox = h('div', { class: 'challenge-options' })
  const status = h('p', { class: 'form-status', role: 'status', 'aria-live': 'polite' })
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enviar reto')
  const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cancelar')
  cancel.addEventListener('click', dispose)
  let chosen: GameId | null = null

  const list = h('div', { class: 'choice-games', role: 'radiogroup', 'aria-label': 'Juego' })
  for (const g of GAME_CATALOG) {
    const playable = !!getGame(g.id)
    const input = h('input', { type: 'radio', name: 'challenge-game', value: g.id, class: 'sr-only', disabled: !playable })
    const label = h(
      'label',
      { class: `game-choice${playable ? '' : ' is-soon'}` },
      input,
      h('span', { class: 'game-choice-face', style: `--c:${g.color}` }, g.name, playable ? null : h('small', {}, 'Próximamente')),
    )
    input.addEventListener('change', () => {
      chosen = g.id
      renderOptions(g.id)
    })
    if (playable && !chosen) {
      input.checked = true
      chosen = g.id
    }
    list.append(label)
  }

  const renderOptions = (id: GameId): void => {
    optionsBox.replaceChildren()
    for (const opt of getGame(id)?.options ?? []) {
      const select = h('select', { name: opt.key, class: 'select' })
      for (const c of opt.choices) select.append(h('option', { value: c.value }, c.label))
      optionsBox.append(h('label', { class: 'field-inline' }, h('span', {}, opt.label), select))
    }
  }
  if (chosen) renderOptions(chosen)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (!chosen) return
    const options: Record<string, string> = {}
    for (const s of optionsBox.querySelectorAll('select')) options[s.name] = s.value
    status.textContent = ''
    void send(chosen, options, submit, status)
  })
  form.append(h('p', { class: 'legend' }, 'Elige el juego'), list, optionsBox, status, h('div', { class: 'row-actions' }, cancel, submit))
  body.replaceChildren(form)
  submit.focus()
  return dispose
}
