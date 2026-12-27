// La ficha de una persona: junto a su personaje en escritorio, hoja inferior en móvil.

import { h } from '../dom'
import { routeHash } from '../router'

export type CardData = {
  uid: string
  name: string
  elo: number | null
  duel: string
  best: string | null
  /** Se ofrece «Retar»; `why` explica por qué no se puede. */
  canRetar: boolean
  why: string | null
}

export type CardHandle = {
  uid: string
  update(data: CardData): void
  /** Vuelve a colocarla junto a su ancla. */
  place(): void
  close(): void
}

export function openPersonCard(p: {
  data: CardData
  sheet: boolean
  anchor: () => HTMLElement | null
  onRetar: () => void
  onClose: () => void
}): CardHandle {
  const uid = p.data.uid
  const close = h('button', { class: 'pc-close', type: 'button', 'aria-label': 'Cerrar la ficha' }, '×')
  const title = h('h2', { class: 'pc-name', id: 'pc-title' })
  const elo = h('p', { class: 'pc-elo' })
  const duel = h('p', { class: 'pc-duel' })
  const best = h('p', { class: 'pc-best' })
  const why = h('p', { class: 'pc-why' })
  const retar = h('button', { class: 'pc-retar', type: 'button' }, 'Retar')
  const profile = h('a', { class: 'pc-profile', href: routeHash('profile', { uid }) }, 'Ver su cromo')
  const actions = h('div', { class: 'pc-actions' }, profile)
  const card = h('div', { class: p.sheet ? 'person-card is-sheet' : 'person-card', role: 'dialog', 'aria-labelledby': 'pc-title' }, close, title, elo, duel, best, why, actions)

  const update = (d: CardData): void => {
    title.textContent = d.name
    elo.textContent = d.elo === null ? 'Sin ELO todavía' : `ELO ${d.elo}`
    duel.textContent = d.duel
    best.textContent = d.best ?? ''
    best.hidden = !d.best
    why.textContent = d.why ?? ''
    why.hidden = !d.why
    retar.disabled = d.canRetar && !!d.why
    retar.setAttribute('aria-label', `Retar a ${d.name}`)
    if (!d.canRetar) {
      if (document.activeElement === retar) close.focus()
      retar.remove()
    } else if (!retar.isConnected) actions.prepend(retar)
  }

  /** A la derecha del personaje si cabe; si no, a la izquierda. Sin salirse de la ventana. */
  const place = (): void => {
    const anchor = p.anchor()
    if (p.sheet || !anchor) return
    const a = anchor.getBoundingClientRect()
    const w = card.offsetWidth
    const height = card.offsetHeight
    const vw = document.documentElement.clientWidth || window.innerWidth
    const right = a.right + 10
    const x = right + w <= vw - 8 ? right : Math.max(8, a.left - 10 - w)
    const y = Math.max(8, Math.min(a.top, window.innerHeight - height - 8))
    card.style.left = `${x + window.scrollX}px`
    card.style.top = `${y + window.scrollY}px`
  }

  let closed = false
  const dismiss = (): void => {
    if (closed) return
    closed = true
    document.removeEventListener('keydown', onKey)
    document.removeEventListener('click', onOutside, true)
    const inside = card.contains(document.activeElement) || document.activeElement === document.body
    card.remove()
    if (inside) p.anchor()?.focus({ preventScroll: true })
    p.onClose()
  }
  const onKey = (e: KeyboardEvent): void => {
    // Con un diálogo encima, el Escape es suyo.
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) dismiss()
  }
  const onOutside = (e: Event): void => {
    const t = e.target as Element
    // Lo que pasa en un diálogo encima no es «fuera de la ficha».
    if (t.closest?.('dialog')) return
    if (!card.contains(t) && !p.anchor()?.contains(t)) dismiss()
  }

  close.addEventListener('click', dismiss)
  retar.addEventListener('click', () => {
    dismiss()
    p.onRetar()
  })
  document.addEventListener('keydown', onKey)
  document.addEventListener('click', onOutside, true)

  update(p.data)
  document.body.append(card)
  place()
  if (retar.isConnected && !retar.disabled) retar.focus({ preventScroll: true })
  else close.focus({ preventScroll: true })
  return { uid, update, place, close: dismiss }
}
