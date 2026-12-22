import { CHALLENGE_TTL_MS, cancelChallenge, getChallenge, sendChallenge, watchOutgoing } from '../../core/challenges'
import type { GameId } from '../../core/contracts'
import type { UserDoc } from '../../core/types'
import { getGame } from '../../games/registry'
import { GAME_CATALOG, challengeErrorMessage, gameName } from '../catalog'
import { h } from '../dom'
import { routeHash, navigate } from '../router'
import { h2hLine } from './h2h-line'
import { openModal, type Modal } from './modal'

/** Tras darlo por caducado, cuánto se sigue escuchando por si llega tarde la aceptación. */
const LINGER_MS = 5_000

export type ChallengeFlowParams = {
  me: string
  opponent: Pick<UserDoc, 'uid' | 'name'>
  /** Con juego (revancha) se envía directamente; sin él, primero se elige. */
  game?: GameId
  options?: Record<string, string>
  /** Solo la revancha lleva ese título; un reto normal con juego dice «Retar a …». */
  rematch?: boolean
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
  /** El reto puede seguir pendiente en el servidor (aún no lo hemos cerrado). */
  let pending = false
  let settling = false
  let unwatch: (() => void) | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  let linger: ReturnType<typeof setTimeout> | null = null

  const stopTicker = (): void => {
    if (ticker) clearInterval(ticker)
    ticker = null
  }
  /**
   * Al cerrar la pestaña con el reto vivo se retira (sin esperar respuesta):
   * si el rival lo aceptase después, perderíamos por abandono sin jugar.
   */
  const onPageHide = (): void => {
    if (!pending || settling || !challengeId) return
    void cancelChallenge(challengeId).catch(() => {})
  }
  window.addEventListener('pagehide', onPageHide)

  const stop = (): void => {
    unwatch?.()
    unwatch = null
    stopTicker()
    if (linger) clearTimeout(linger)
    linger = null
  }
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    window.removeEventListener('pagehide', onPageHide)
    stop()
    // Se sale con el reto vivo: se retira; si ya lo habían aceptado, a la partida.
    if (pending && !settling) void settle('leave')
    modal?.close()
  }
  modal = openModal(p.rematch ? 'Revancha' : `Retar a ${p.opponent.name}`, { onClose: dispose, className: 'challenge-modal' })
  const body = modal.body
  // Cara a cara con el rival, bajo el título, en cuanto se conoce el juego.
  const h2hSlot = h('div', { class: 'h2h-slot' })
  body.before(h2hSlot)
  const showH2h = (game: GameId): void => {
    h2hSlot.replaceChildren(h2hLine({ me: p.me, opp: p.opponent.uid, game }))
  }

  const goMatch = (matchId: string): void => {
    pending = false
    stop()
    dispose()
    navigate(routeHash('match', { id: matchId }))
  }

  const finalMessage = (text: string): void => {
    if (disposed) return
    stopTicker()
    pending = false
    // El aviso de aceptación puede llegar tarde: se sigue escuchando unos segundos.
    if (unwatch && !linger) linger = setTimeout(stop, LINGER_MS)
    const close = h('button', { class: 'btn btn-primary', type: 'button' }, 'Cerrar')
    close.addEventListener('click', dispose)
    body.replaceChildren(h('p', { class: 'challenge-final', role: 'status' }, text), h('div', { class: 'row-actions' }, close))
    close.focus()
  }

  /**
   * Cierra el reto en el servidor antes de darlo por perdido: si cancelar
   * falla es que ya no estaba pendiente, y si lo aceptaron se va a la partida.
   */
  const settle = async (kind: 'expired' | 'cancel' | 'leave'): Promise<void> => {
    const id = challengeId
    if (!id || settling) return
    settling = true
    pending = false
    stopTicker()
    if (kind === 'expired' && !disposed) body.replaceChildren(h('p', { class: 'waiting', role: 'status' }, 'Comprobando…'))
    try {
      await cancelChallenge(id)
    } catch {
      const c = await getChallenge(id).catch(() => null)
      if (c?.status === 'accepted' && c.matchId) {
        goMatch(c.matchId)
        return
      }
      if (c?.status === 'declined') {
        finalMessage(`${p.opponent.name} ha rechazado el reto.`)
        return
      }
    }
    if (kind === 'cancel') dispose()
    else if (kind === 'expired') finalMessage(`${p.opponent.name} no ha respondido a tiempo. El reto ha caducado.`)
  }

  const wait = (game: GameId, expiresAt: number): void => {
    const count = h('span', { class: 'countdown' }, '30')
    const status = h('p', { class: 'waiting', role: 'status', 'aria-live': 'polite' }, 'Esperando respuesta… (', count, ' s)')
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cancelar')
    cancel.addEventListener('click', () => {
      cancel.disabled = true
      void settle('cancel')
    })
    body.replaceChildren(
      h(
        'div',
        { class: 'toast-board' },
        h('p', { class: 'toast-title' }, `${gameName(game)} contra ${p.opponent.name}`),
        h('div', { class: 'waiting-ring', 'aria-hidden': 'true' }),
        status,
      ),
      h('div', { class: 'row-actions' }, cancel),
    )
    cancel.focus()
    const tick = (): void => {
      const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      count.textContent = String(left)
      if (left <= 0) void settle('expired')
    }
    tick()
    ticker = setInterval(tick, 250)
    let seen = false
    unwatch = watchOutgoing(p.me, (list) => {
      if (disposed) return
      const c = list.find((x) => x.id === challengeId)
      if (c) {
        seen = true
        expiresAt = c.expiresAt?.toMillis() ?? expiresAt
        // Aceptado: a la partida, aunque ya estuviéramos cerrando o mostrando "caducado".
        if (c.status === 'accepted' && c.matchId) goMatch(c.matchId)
      } else if (seen && pending && !settling) {
        // Desaparece sin que lo cerremos nosotros: rechazado (o marcado caducado).
        pending = false
        settling = true
        void getChallenge(challengeId!)
          .catch(() => null)
          .then((now) =>
            finalMessage(
              now?.status === 'declined'
                ? `${p.opponent.name} ha rechazado el reto.`
                : `${p.opponent.name} no ha respondido a tiempo.`,
            ),
          )
      }
    })
  }

  const send = async (game: GameId, options: Record<string, string>, button?: HTMLButtonElement, status?: HTMLElement): Promise<void> => {
    if (button) button.disabled = true
    try {
      const id = await sendChallenge(p.opponent.uid, game, options)
      challengeId = id
      pending = true
      if (disposed) {
        void settle('leave')
        return
      }
      wait(game, Date.now() + CHALLENGE_TTL_MS)
    } catch (err) {
      console.error('reto: no se pudo enviar', err)
      if (status) status.textContent = challengeErrorMessage(err)
      else finalMessage(`No se ha podido enviar el reto. ${challengeErrorMessage(err)}`)
      if (button) button.disabled = false
    }
  }

  // Con juego prefijado se envía ya solo en revancha, con opciones dadas o si el juego no tiene opciones.
  if (p.game && (p.rematch || p.options || !getGame(p.game)?.options?.length)) {
    showH2h(p.game)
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
  const fixedGame = p.game ?? null

  const list = h('div', { class: 'choice-games', role: 'radiogroup', 'aria-label': 'Juego' })
  for (const g of fixedGame ? [] : GAME_CATALOG) {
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
      showH2h(g.id)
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
      if (opt.display === 'cards') {
        const cards = h('div', { class: 'option-cards', role: 'radiogroup', 'aria-label': opt.label })
        opt.choices.forEach((c, i) => {
          const input = h('input', { type: 'radio', name: opt.key, value: c.value, class: 'sr-only', checked: i === 0 })
          cards.append(
            h(
              'label',
              { class: 'option-card' },
              input,
              h(
                'span',
                { class: 'option-card-face' },
                c.preview?.({ animate: true }),
                h('span', { class: 'option-card-name' }, c.label),
                c.detail ? h('small', { class: 'option-card-detail' }, c.detail) : null,
              ),
            ),
          )
        })
        optionsBox.append(h('div', { class: 'field-cards' }, h('span', { class: 'legend' }, opt.label), cards))
        continue
      }
      const select = h('select', { name: opt.key, class: 'select' })
      for (const c of opt.choices) select.append(h('option', { value: c.value }, c.label))
      optionsBox.append(h('label', { class: 'field-inline' }, h('span', {}, opt.label), select))
    }
  }
  if (fixedGame) chosen = fixedGame
  if (chosen) {
    renderOptions(chosen)
    showH2h(chosen)
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (!chosen) return
    const options: Record<string, string> = {}
    for (const s of optionsBox.querySelectorAll('select')) options[s.name] = s.value
    for (const r of optionsBox.querySelectorAll<HTMLInputElement>('input[type=radio]:checked')) options[r.name] = r.value
    status.textContent = ''
    void send(chosen, options, submit, status)
  })
  form.append(
    fixedGame ? h('p', { class: 'legend' }, gameName(fixedGame)) : h('p', { class: 'legend' }, 'Elige el juego'),
    ...(fixedGame ? [] : [list]),
    optionsBox, status,
    h('div', { class: 'row-actions' }, cancel, submit),
  )
  body.replaceChildren(form)
  submit.focus()
  return dispose
}
