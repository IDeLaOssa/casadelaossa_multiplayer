import type { GameId } from '../../core/contracts'
import { globalRating } from '../../core/elo'
import { listMatchesOf, watchActiveMatches, type MatchWithId } from '../../core/matches'
import { watchPresence, type PresenceState } from '../../core/presence'
import { listFinishedTournaments, type TournamentWithId } from '../../core/tournaments'
import type { UserDoc } from '../../core/types'
import { rankings, watchUsers } from '../../core/users'
import { avatarCanvas } from '../avatar-canvas'
import { watchChampion, withTrophy } from '../champion'
import { GAME_CATALOG, REASON_TEXT, formatDelta, gameName, headToHead, outcomeFor } from '../catalog'
import { avatarThumb } from '../components/avatar-thumb'
import { gameIcon } from '../components/game-icon'
import { startChallengeFlow } from '../components/outgoing-challenge'
import { championCup, shortNames } from '../components/sticker'
import { h, type Cleanup } from '../dom'
import { routeHash } from '../router'
import { currentStreak, eloSeries, totalRecord } from '../stats'

export type ProfileParams = { uid: string; me: string }

const BUSY_TITLE = 'Tienes una partida en curso: termínala antes de retar.'
const UNKNOWN = '¿?'
const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'short' })

/** «Campeón de: Copa de Navidad (dic 2026)». */
function titleText(t: TournamentWithId): string {
  const d = t.finishedAt?.toDate()
  return `Campeón de: ${t.name}${d ? ` (${monthFmt.format(d)} ${d.getFullYear()})` : ''}`
}
const RESULT_LETTER = { win: 'V', draw: 'E', loss: 'D' } as const
const SVG_NS = 'http://www.w3.org/2000/svg'
const CHART_W = 420
const CHART_H = 180
const CHART_PAD = 12
/** Margen horizontal (unidades del viewBox) para que ni la línea ni el marcador final se recorten. */
const CHART_PAD_X = 16

/** Juego con más partidas jugadas; null si no hay ninguna. */
function mostPlayed(user: UserDoc): GameId | null {
  let best: GameId | null = null
  let bestGames = 0
  for (const g of GAME_CATALOG) {
    const games = user.ratings?.[g.id]?.games ?? 0
    if (games > bestGames) {
      best = g.id
      bestGames = games
    }
  }
  return best
}

/** Longitud de la barra de ELO como porcentaje (1000 → 0 %, 1400 → 100 %). */
function barWidth(elo: number): string {
  return `${Math.max(0, Math.min(100, Math.round((elo - 1000) / 4)))}%`
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

/**
 * Gráfica de líneas de la serie de ELO; la línea se dibuja sola con `draw`.
 * El marcador del último punto es un div posicionado en porcentaje: con
 * preserveAspectRatio="none" un <circle> del SVG se deformaría.
 */
function chartSvg(series: number[]): HTMLElement {
  const min = Math.min(...series)
  const max = Math.max(...series)
  const span = max - min || 1
  const pts = series.map((v, i) => {
    const x = series.length === 1 ? CHART_W - CHART_PAD_X : CHART_PAD_X + (i / (series.length - 1)) * (CHART_W - 2 * CHART_PAD_X)
    const y = max === min ? CHART_H / 2 : CHART_PAD + (1 - (v - min) / span) * (CHART_H - 2 * CHART_PAD)
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const
  })
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')
  const last = pts[pts.length - 1]
  const svg = svgEl('svg', {
    class: 'pf-svg',
    width: '100%',
    height: String(CHART_H),
    viewBox: `0 0 ${CHART_W} ${CHART_H}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `Evolución del ELO de ${series[0]} a ${series[series.length - 1]}`,
  })
  svg.append(
    svgEl('path', { class: 'pf-grid', d: `M0 ${CHART_H * 0.78} H${CHART_W} M0 ${CHART_H * 0.5} H${CHART_W} M0 ${CHART_H * 0.22} H${CHART_W}` }),
    svgEl('path', { class: 'pf-line', d, pathLength: '900', fill: 'none' }),
  )
  const end = h('div', { class: 'pf-end', 'aria-hidden': 'true' })
  end.style.left = `${Math.round((last[0] / CHART_W) * 10000) / 100}%`
  end.style.top = `${Math.round((last[1] / CHART_H) * 10000) / 100}%`
  return h('div', { class: 'pf-plot' }, svg, end)
}

type BarRef = { val: HTMLElement; fill: HTMLElement; key: string | null }

/** Mi cromo (o el de otra persona): ficha, ELO por juego, evolución, últimas partidas y cara a cara. */
export function render(container: HTMLElement, params: ProfileParams): Cleanup {
  const { uid, me } = params
  const isMe = uid === me

  let users: UserDoc[] | null = null
  let matches: MatchWithId[] | null = null
  let failed = false
  let presence: Record<string, PresenceState> = {}
  let busy = false
  let disposed = false
  let champion: string | null = null
  let closeFlow: (() => void) | null = null
  /** Juego elegido a mano en el selector; null = el de más partidas. */
  let picked: GameId | null = null

  const root = h('main', { class: 'screen al screen-profile' }, h('p', { class: 'loading' }, 'Cargando perfil…'))
  container.replaceChildren(root)

  // ---- estructura fija (se crea una vez; los repintados solo tocan lo que cambia) ----
  const pic = h('div', { class: 'pf-pic sticker-pic' })
  const rank = h('span', { class: 'pf-rank' })
  const nameEl = h('h1', { class: 'pf-name' })
  const shortName = h('span', { class: 'sticker-name' })
  const elo = h('div', { class: 'pf-elo' })
  const titles = h('ul', { class: 'pf-titles', hidden: true })
  const streakSlot = h('div', { class: 'pf-streak-slot' })
  let streak: HTMLElement | null = null
  const recBox = (cls: string, label: string): { box: HTMLElement; num: HTMLElement } => {
    const num = h('b', {})
    return { box: h('div', { class: `pf-rec-box ${cls}` }, num, h('span', {}, label)), num }
  }
  const rw = recBox('is-win', 'Ganadas')
  const rd = recBox('is-draw', 'Tablas')
  const rl = recBox('is-loss', 'Perdidas')
  const rec = h('div', { class: 'pf-rec' }, rw.box, rd.box, rl.box)
  const actionSlot = h('div', { class: 'pf-action' })
  const number = h('p', { class: 'al-note' })
  const cupSlot = h('span', { class: 'sticker-cup', hidden: true }, championCup(34))
  const cromo = h('div', { class: 'sticker sticker-me pf-sticker' }, pic, cupSlot, h('div', { class: 'sticker-foot' }, shortName))
  const card = h(
    'section',
    { class: 'pf-card', 'aria-label': 'Ficha' },
    cromo,
    h('div', { class: 'pf-facts' }, h('div', { class: 'pf-elo-label' }, 'ELO global'), elo, rank, streakSlot, titles, actionSlot),
    rec,
  )

  const select = h('select', { class: 'pf-select', id: 'pf-game', 'aria-label': 'Juego de la gráfica' })
  for (const g of GAME_CATALOG) select.append(h('option', { value: g.id }, g.name))
  const chartBody = h('div', { class: 'pf-chart-body' })
  const chart = h(
    'section',
    { class: 'pf-chart', 'aria-labelledby': 'pf-chart-title' },
    h('div', { class: 'pf-chart-head' }, h('h2', { id: 'pf-chart-title', class: 'pf-kicker' }, 'Evolución'), select),
    chartBody,
  )

  const barRefs = new Map<GameId, BarRef>()
  const bars = h(
    'ul',
    { class: 'pf-bars' },
    ...GAME_CATALOG.map((g) => {
      const val = h('span', { class: 'pf-bar-val' })
      const fill = h('span', { class: 'pf-bar-fill' })
      barRefs.set(g.id, { val, fill, key: null })
      return h('li', { class: 'pf-bar' }, gameIcon(g.id, 34), h('span', { class: 'pf-bar-name' }, g.name), h('span', { class: 'pf-bar-track' }, fill), val)
    }),
  )
  const barsPanel = h('section', { class: 'pf-bars-panel', 'aria-labelledby': 'pf-bars-title' }, h('h2', { id: 'pf-bars-title', class: 'pf-kicker' }, 'Por juego'), bars)

  const historyBody = h('div', { class: 'pf-history-body' })
  const history = h('section', { class: 'pf-history', 'aria-labelledby': 'pf-hist-title' }, h('h2', { id: 'pf-hist-title', class: 'pf-kicker' }, 'Últimas partidas'), historyBody)

  const h2hBody = h('div', { class: 'pf-h2h-body' })
  const h2hPanel = h('section', { class: 'pf-h2h-panel', 'aria-labelledby': 'pf-h2h-title' }, h('h2', { id: 'pf-h2h-title', class: 'pf-kicker' }, 'Cara a cara'), h2hBody)

  const main = h('div', { class: 'pf-main' }, h('div', { class: 'pf-row' }, barsPanel, chart), history, h2hPanel)
  const top = h('div', { class: 'al-top' }, nameEl, number)
  const layout = h('div', { class: 'pf-layout al-paper' }, card, main)

  let built = false
  let picKey = ''
  let chartKey = ''
  let historyKey = ''
  let h2hKey = ''
  let retarBtn: HTMLButtonElement | null = null
  const editLink = isMe ? h('a', { class: 'pf-edit', href: routeHash('avatar') }, 'Cambiar avatar') : null

  select.addEventListener('change', () => {
    picked = select.value as GameId
    paintChart()
  })

  const currentUser = (): UserDoc | undefined => users?.find((u) => u.uid === uid)

  const paintCard = (user: UserDoc): void => {
    setText(nameEl, isMe ? 'Mi cromo' : user.name)
    setText(shortName, shortNames(users ?? []).get(uid) ?? user.name)
    setText(number, user.avatar ? `N.º ${user.avatar.number}` : '')
    cupSlot.hidden = uid !== champion
    const g = globalRating(user.ratings ?? {})
    setText(elo, g === null ? '—' : String(g))
    const ranked = rankings(users ?? [], 'global').filter((r) => r.value !== null)
    const pos = ranked.findIndex((r) => r.user.uid === uid)
    setText(rank, pos < 0 ? 'Sin clasificar todavía' : `${pos + 1}.º de ${ranked.length}`)
    cromo.classList.toggle('is-foil', pos === 0)
    const rc = totalRecord(user)
    setText(rw.num, String(rc.wins))
    setText(rd.num, String(rc.draws))
    setText(rl.num, String(rc.losses))
    const key = JSON.stringify([user.name, user.avatar ?? null])
    if (key !== picKey) {
      picKey = key
      pic.replaceChildren(user.avatar ? avatarCanvas(user.avatar, 280, user.name) : h('span', { class: 'sticker-slot', 'aria-hidden': 'true' }, '?'))
    }
  }

  const paintStreak = (): void => {
    const s = matches ? currentStreak(matches, uid) : 0
    if (s < 2) {
      streak?.remove()
      streak = null
      return
    }
    if (!streak) {
      streak = h('div', { class: 'pf-streak' })
      streakSlot.append(streak)
    }
    setText(streak, `Racha de ${s} victorias`)
  }

  const paintBars = (user: UserDoc): void => {
    for (const g of GAME_CATALOG) {
      const ref = barRefs.get(g.id)!
      const r = user.ratings?.[g.id]
      const key = r ? String(r.elo) : '—'
      if (key === ref.key) continue
      ref.key = key
      setText(ref.val, r ? String(r.elo) : '—')
      ref.fill.style.setProperty('--w', r ? barWidth(r.elo) : '0%')
    }
  }

  const paintChart = (): void => {
    const user = currentUser()
    if (!user) return
    const game = picked ?? mostPlayed(user)
    if (select.value !== (game ?? '')) select.value = game ?? GAME_CATALOG[0].id
    let key: string
    let content: HTMLElement | null = null
    const r = game ? user.ratings?.[game] : undefined
    if (failed) {
      key = 'failed'
      content = h('p', { class: 'pf-empty' }, 'No se ha podido cargar el historial.')
    } else if (!matches) {
      key = 'loading'
      content = h('p', { class: 'pf-empty' }, 'Cargando partidas…')
    } else if (!game || !r) {
      key = 'empty'
      content = h('p', { class: 'pf-empty' }, 'Aún no hay partidas')
    } else {
      const series = eloSeries(matches, uid, game, r.elo)
      key = JSON.stringify([game, series])
      if (key !== chartKey) content = chartSvg(series)
    }
    if (key === chartKey || !content) return
    chartKey = key
    chartBody.replaceChildren(content)
  }

  const paintHistory = (): void => {
    if (!users) return
    const names = new Map(users.map((u) => [u.uid, withTrophy(u.name, u.uid, champion)]))
    let key: string
    let content: HTMLElement | null = null
    if (failed) {
      key = 'failed'
      content = h('p', { class: 'pf-empty' }, 'No se ha podido cargar el historial.')
    } else if (!matches) {
      key = 'loading'
      content = h('p', { class: 'pf-empty' }, 'Cargando partidas…')
    } else {
      const recent = matches.filter((m) => m.status === 'applied').slice(0, 10)
      key = JSON.stringify(recent.map((m) => [m.id, names.get(m.players[0] === uid ? m.players[1] : m.players[0]) ?? UNKNOWN]))
      if (key !== historyKey) {
        content =
          recent.length === 0
            ? h('p', { class: 'pf-empty' }, 'Aún no hay partidas')
            : h('ol', { class: 'pf-matches' }, ...recent.map((m, i) => matchRow(m, i, names)))
      }
    }
    if (key === historyKey || !content) return
    historyKey = key
    historyBody.replaceChildren(content)
  }

  /** Récord contra cada rival; solo se rehace si cambian las partidas o los jugadores. */
  const paintH2h = (): void => {
    if (!users) return
    let key: string
    let content: HTMLElement | null = null
    if (failed) {
      key = 'failed'
      content = h('p', { class: 'pf-empty' }, 'No se ha podido cargar el historial.')
    } else if (!matches) {
      key = 'loading'
      content = h('p', { class: 'pf-empty' }, 'Cargando partidas…')
    } else {
      const rivals = users.filter((u) => u.uid !== uid).sort((a, b) => a.name.localeCompare(b.name, 'es'))
      const table = headToHead(matches, uid)
      key = JSON.stringify([rivals.map((r) => [r.uid, withTrophy(r.name, r.uid, champion), r.avatar ?? null]), [...table.values()]])
      if (key !== h2hKey) {
        content =
          rivals.length === 0
            ? h('p', { class: 'pf-empty' }, 'Aún no hay rivales')
            : h(
                'ul',
                { class: 'pf-h2h' },
                ...rivals.map((r) => {
                  const row = table.get(r.uid)
                  return h(
                    'li',
                    { class: 'pf-h2h-row' },
                    avatarThumb(r, 40),
                    h('a', { class: 'pf-h2h-name', href: routeHash('profile', { uid: r.uid }) }, withTrophy(r.name, r.uid, champion)),
                    row
                      ? h('span', { class: 'pf-h2h-score' }, h('b', { class: 'w' }, `${row.wins}V`), ' ', h('b', { class: 'd' }, `${row.draws}E`), ' ', h('b', { class: 'l' }, `${row.losses}D`))
                      : h('span', { class: 'pf-h2h-score is-empty' }, 'Sin partidas'),
                  )
                }),
              )
      }
    }
    if (key === h2hKey || !content) return
    h2hKey = key
    h2hBody.replaceChildren(content)
  }

  const matchRow = (m: MatchWithId, i: number, names: Map<string, string>): HTMLElement => {
    const rival = m.players[0] === uid ? m.players[1] : m.players[0]
    const o = outcomeFor(m, uid) ?? 'draw'
    const d = m.eloDelta?.[uid]
    const reason = m.reports?.[uid]?.reason ?? m.reports?.[rival]?.reason
    const how = m.resolution ? 'Resuelta por el admin' : reason ? REASON_TEXT[reason] : ''
    const vs = names.get(rival)
    return h(
      'li',
      { class: `pf-match is-${o}`, style: `--d:${i * 0.07}s` },
      h('span', { class: 'pf-res' }, RESULT_LETTER[o]),
      h('span', { class: 'pf-vs' }, 'contra ', vs === undefined ? UNKNOWN : h('a', { href: routeHash('profile', { uid: rival }) }, vs)),
      h('span', { class: 'pf-game' }, gameName(m.game)),
      h('span', { class: 'pf-how' }, how),
      h('span', { class: 'pf-delta' }, d === undefined ? '—' : formatDelta(d)),
      // Solo en mi perfil y en partidas de ajedrez ya terminadas que he jugado.
      isMe && m.game === 'chess' && m.status !== 'active' && m.players.includes(me)
        ? h('a', { class: 'pf-analyze', href: routeHash('analisis', { id: m.id }) }, 'Analizar partida')
        : null,
    )
  }

  /** Solo «Retar» (o «Cambiar avatar» en el propio): presencia y partidas activas no tocan nada más. */
  const paintAction = (): void => {
    const user = currentUser()
    if (editLink) {
      if (user && !editLink.parentElement) actionSlot.append(editLink)
      return
    }
    const show = !!user && presence[uid] === 'online'
    if (!show) {
      if (retarBtn) {
        retarBtn.remove()
        retarBtn = null
      }
      return
    }
    if (!retarBtn) {
      const btn = h('button', { class: 'pf-retar al-cta', type: 'button' }, 'Retar')
      btn.addEventListener('click', () => {
        const opponent = currentUser()
        if (!opponent) return
        closeFlow?.()
        closeFlow = startChallengeFlow({ me, opponent })
      })
      retarBtn = btn
      actionSlot.append(btn)
    }
    retarBtn.disabled = busy
    if (busy) retarBtn.title = BUSY_TITLE
    else retarBtn.removeAttribute('title')
  }

  const paint = (): void => {
    if (disposed || !users) return
    const user = currentUser()
    if (!user) {
      built = false
      retarBtn = null
      picKey = chartKey = historyKey = h2hKey = ''
      for (const ref of barRefs.values()) ref.key = null
      streak = null
      streakSlot.replaceChildren()
      actionSlot.replaceChildren()
      root.replaceChildren(h('h1', {}, 'Jugador no encontrado'), h('p', {}, h('a', { class: 'link', href: '#/menu' }, 'Volver al menú')))
      return
    }
    if (!built) {
      built = true
      root.replaceChildren(top, layout)
    }
    paintCard(user)
    paintStreak()
    paintBars(user)
    paintChart()
    paintHistory()
    paintH2h()
    paintAction()
  }

  /** Torneos ganados por este jugador; se releen si cambia el campeón vigente. */
  const loadTitles = (): void => {
    listFinishedTournaments()
      .then((list) => {
        if (disposed) return
        const won = list.filter((t) => t.champion === uid)
        titles.hidden = won.length === 0
        titles.replaceChildren(...won.map((t) => h('li', {}, titleText(t))))
      })
      .catch((err) => {
        if (!disposed) console.error('perfil: no se pudieron cargar los torneos ganados', err)
      })
  }
  const unChampion = watchChampion((c) => {
    champion = c
    loadTitles()
    paint()
  })
  const unUsers = watchUsers((list) => {
    if (disposed) return
    users = list
    paint()
  })
  const unPresence = watchPresence((m) => {
    if (disposed) return
    presence = m
    paintAction()
  })
  const unActive = watchActiveMatches(me, (list) => {
    if (disposed) return
    busy = list.length > 0
    paintAction()
  })
  // Todas para el cara a cara; el historial usa las 10 primeras aplicadas.
  listMatchesOf(uid, 1000)
    .then((list) => {
      if (disposed) return
      matches = list
      paint()
    })
    .catch((err) => {
      if (disposed) return
      console.error('perfil: no se pudo cargar el historial', err)
      failed = true
      paint()
    })

  return () => {
    disposed = true
    unChampion()
    unUsers()
    unPresence()
    unActive()
    closeFlow?.()
    closeFlow = null
  }
}

/** Escribe el texto solo si cambia, para no tocar el DOM sin necesidad. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text
}
