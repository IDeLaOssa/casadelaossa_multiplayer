import { watchRecentMatches, type MatchWithId } from '../../core/matches'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { h } from '../dom'
import { prefersReducedMotion } from '../motion'
import { tickerItems } from '../stats'

const WEEK_MS = 7 * 86_400_000

/**
 * Rótulo de noticias del estadio: franja negra con los últimos resultados y
 * rachas del grupo desplazándose en bucle. Devuelve la función que lo quita.
 */
export function mountTicker(host: HTMLElement): () => void {
  let matches: MatchWithId[] = []
  /** Sin la lista de usuarios aún, los nombres saldrían como «¿?»: se espera a tenerla. */
  let users: UserDoc[] | null = null

  const track = h('div', { class: 'ticker-track' })
  const ticker = h('div', { class: 'ticker', role: 'region', 'aria-label': 'Noticias', hidden: true }, track)
  host.append(ticker)

  const group = (items: string[], hidden: boolean): HTMLElement =>
    h(
      'div',
      { class: 'ticker-group', 'aria-hidden': hidden ? 'true' : null },
      ...items.map((t) => h('span', { class: 'ticker-item' }, t)),
    )

  const paint = (): void => {
    const items = users ? tickerItems(matches, new Map(users.map((u) => [u.uid, u.name]))) : []
    ticker.hidden = items.length === 0
    const still = prefersReducedMotion()
    ticker.classList.toggle('is-static', still)
    if (items.length === 0) {
      track.replaceChildren()
    } else if (still) {
      // Sin movimiento: solo la noticia más reciente.
      track.replaceChildren(group(items.slice(0, 1), false))
    } else {
      // Dos copias seguidas: al llegar a la mitad (−50 %) el bucle no se nota.
      track.style.setProperty('--ticker-dur', `${Math.max(16, items.length * 6)}s`)
      track.replaceChildren(group(items, false), group(items, true))
    }
  }

  const unMatches = watchRecentMatches(Date.now() - WEEK_MS, (list) => {
    matches = list
    paint()
  })
  const unUsers = watchUsers((list) => {
    users = list
    paint()
  })

  return () => {
    unMatches()
    unUsers()
    ticker.remove()
  }
}
