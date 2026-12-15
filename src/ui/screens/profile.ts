import { globalRating } from '../../core/elo'
import { listMatchesOf, type MatchWithId } from '../../core/matches'
import type { UserDoc } from '../../core/types'
import { watchUsers } from '../../core/users'
import { GAME_CATALOG, REASON_TEXT, formatDelta, gameName, headToHead, outcomeFor } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'

export type ProfileParams = { uid: string; me: string }

const OUTCOME_TEXT = { win: 'Victoria', loss: 'Derrota', draw: 'Tablas' } as const
const STATUS_TEXT = { active: 'En juego', finished: 'Aplicando…', disputed: 'En disputa', annulled: 'Anulada', applied: '' } as const

const dateFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function render(container: HTMLElement, params: ProfileParams): Cleanup {
  const { uid } = params
  let users: UserDoc[] | null = null
  let matches: MatchWithId[] | null = null
  let failed = false

  const root = h('main', { class: 'screen screen-profile' }, h('p', { class: 'loading' }, 'Cargando perfil…'))
  container.replaceChildren(root)

  const paint = (): void => {
    if (!users) return
    const user = users.find((u) => u.uid === uid)
    if (!user) {
      root.replaceChildren(h('h1', {}, 'Jugador no encontrado'), h('p', {}, h('a', { class: 'link', href: '#/lobby' }, 'Volver al lobby')))
      return
    }
    const byUid = new Map(users.map((u) => [u.uid, u]))
    const g = globalRating(user.ratings ?? {})

    const ratings = h(
      'ul',
      { class: 'rating-grid' },
      ...GAME_CATALOG.map((game) => {
        const r = user.ratings?.[game.id]
        return h(
          'li',
          { class: `rating-card${r ? '' : ' is-empty'}`, style: `--c:${game.color}` },
          h('span', { class: 'rating-game' }, game.name),
          h('span', { class: 'rating-elo' }, r ? String(r.elo) : '—'),
          h('span', { class: 'rating-wdl' }, r ? `${r.games} partidas · ${r.wins}V ${r.draws}E ${r.losses}D` : 'Sin partidas'),
        )
      }),
    )

    let history: HTMLElement
    let h2h: HTMLElement
    if (failed) {
      history = h('p', { class: 'form-status' }, 'No se ha podido cargar el historial.')
      h2h = h('p', { class: 'form-status' }, '—')
    } else if (!matches) {
      history = h('p', { class: 'loading' }, 'Cargando partidas…')
      h2h = h('p', { class: 'loading' }, '…')
    } else {
      const recent = matches.slice(0, 20)
      history =
        recent.length === 0
          ? h('p', { class: 'fine' }, 'Todavía no ha jugado ninguna partida.')
          : h(
              'ol',
              { class: 'history' },
              ...recent.map((m) => {
                const rival = m.players[0] === uid ? m.players[1] : m.players[0]
                const o = outcomeFor(m, uid)
                const d = m.eloDelta?.[uid]
                const reason = m.reports?.[uid]?.reason ?? m.reports?.[rival]?.reason
                const when = m.createdAt?.toDate ? dateFmt.format(m.createdAt.toDate()) : ''
                return h(
                  'li',
                  { class: `history-row is-${o ?? m.status}` },
                  h('span', { class: 'history-result' }, o ? OUTCOME_TEXT[o] : STATUS_TEXT[m.status]),
                  h(
                    'span',
                    { class: 'history-main' },
                    h('span', {}, `${gameName(m.game)} contra `, h('a', { href: routeHash('profile', { uid: rival }) }, byUid.get(rival)?.name ?? 'alguien')),
                    h('span', { class: 'history-meta' }, [when, o && reason && reason !== 'normal' ? REASON_TEXT[reason] : ''].filter(Boolean).join(' · ')),
                  ),
                  h('a', { class: 'history-delta' + (d === undefined ? '' : d > 0 ? ' is-up' : d < 0 ? ' is-down' : ''), href: routeHash('result', { id: m.id }) }, d === undefined ? '—' : formatDelta(d)),
                )
              }),
            )
      const table = headToHead(matches, uid)
      const rivals = users.filter((u) => u.uid !== uid).sort((a, b) => a.name.localeCompare(b.name, 'es'))
      h2h = h(
        'ul',
        { class: 'h2h' },
        ...rivals.map((r) => {
          const row = table.get(r.uid)
          return h(
            'li',
            { class: 'h2h-row' },
            avatarThumb(r, 32),
            h('a', { class: 'h2h-name', href: routeHash('profile', { uid: r.uid }) }, r.name),
            row
              ? h('span', { class: 'h2h-score' }, h('b', { class: 'w' }, `${row.wins}V`), ' ', h('b', { class: 'd' }, `${row.draws}E`), ' ', h('b', { class: 'l' }, `${row.losses}D`))
              : h('span', { class: 'h2h-score is-empty' }, 'Sin partidas'),
          )
        }),
      )
    }

    root.replaceChildren(
      h(
        'header',
        { class: 'profile-head' },
        avatarThumb(user, 96),
        h(
          'div',
          {},
          h('h1', {}, user.name),
          h('p', { class: 'lede' }, g === null ? 'Global: sin clasificar' : `Global: ${g} ELO`),
        ),
      ),
      h('section', { class: 'panel', 'aria-labelledby': 'p-ratings' }, h('h2', { id: 'p-ratings' }, 'ELO por juego'), ratings),
      h(
        'div',
        { class: 'profile-cols' },
        h('section', { class: 'panel', 'aria-labelledby': 'p-history' }, h('h2', { id: 'p-history' }, 'Últimas partidas'), history),
        h('section', { class: 'panel', 'aria-labelledby': 'p-h2h' }, h('h2', { id: 'p-h2h' }, 'Cara a cara'), h2h),
      ),
    )
  }

  let disposed = false
  const unUsers = watchUsers((list) => {
    users = list
    paint()
  })
  // Todas para el cara a cara; las 20 primeras son el historial.
  listMatchesOf(uid, 1000)
    .then((list) => {
      if (disposed) return
      matches = list
      paint()
    })
    .catch((err) => {
      console.error('perfil: no se pudo cargar el historial', err)
      failed = true
      paint()
    })
  return () => {
    disposed = true
    unUsers()
  }
}
