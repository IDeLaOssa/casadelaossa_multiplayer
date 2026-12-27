import type { GameId, GameInstance, GameModule, PlayerInfo } from '../../core/contracts'
import { ratingOf, watchUsers } from '../../core/users'
import { getGame } from '../../games/registry'
import { createKeyboardMouseInput } from '../../input/keyboard-mouse'
import { gameName } from '../catalog'
import { createMatchMenu } from '../components/match-menu'
import { h, type Cleanup } from '../dom'
import { navigate, routeHash } from '../router'

export type PracticeParams = { uid: string; game: string; circuit?: string }

/**
 * Entrenamiento en solitario: la misma pantalla a pantalla completa de la partida, sin partida, sin
 * ELO y sin marcar «jugando» (sigo disponible para retos; el aviso sale por encima).
 */
export function render(container: HTMLElement, params: PracticeParams): Cleanup {
  const module = getGame(params.game as GameId)
  if (!module?.practice) {
    navigate(routeHash('juegos'), { replace: true })
    return () => {}
  }
  // Las opciones que se eligen en tarjetas (el circuito) se piden antes de entrar.
  const cards = module.options?.find((o) => o.display === 'cards')
  if (cards) {
    const choices = cards.choices.filter((c) => c.value !== 'random')
    if (!choices.some((c) => c.value === params.circuit)) return chooser(container, module, choices)
  }
  return play(container, module, params, cards ? { [cards.key]: params.circuit! } : {})
}

type Choices = NonNullable<GameModule['options']>[number]['choices']

function chooser(container: HTMLElement, module: GameModule, choices: Choices): Cleanup {
  const list = choices.map((c) =>
    h(
      'a',
      { class: 'option-card pr-circuit', href: routeHash('entrenar', { game: module.id, circuit: c.value }) },
      h(
        'span',
        { class: 'option-card-face' },
        c.preview?.({ animate: true }),
        h('span', { class: 'option-card-name' }, c.label),
        c.detail ? h('small', { class: 'option-card-detail' }, c.detail) : null,
      ),
    ),
  )
  container.replaceChildren(
    h(
      'main',
      { class: 'screen al screen-practice-pick' },
      h('div', { class: 'al-top' }, h('h1', {}, 'Entrenar'), h('a', { class: 'pr-back', href: routeHash('juegos', { game: module.id }) }, 'Volver')),
      h('div', { class: 'al-paper' }, h('h2', { class: 'pr-legend' }, 'Elige circuito'), h('div', { class: 'pr-list' }, ...list)),
    ),
  )
  return () => {}
}

function play(container: HTMLElement, module: GameModule, params: PracticeParams, options: Record<string, string>): Cleanup {
  let game: GameInstance | null = null
  let me: PlayerInfo | null = null
  const stage = h('div', { class: 'match-stage' })
  const loading = h('p', { class: 'loading' }, 'Cargando…')
  const restart = h('button', { class: 'btn btn-ghost btn-small btn-leave', type: 'button' }, 'Empezar de nuevo')
  const leave = h('button', { class: 'btn btn-ghost btn-small btn-leave', type: 'button' }, 'Salir del entrenamiento')
  const menu = createMatchMenu({
    title: gameName(module.id),
    leave: h('div', { class: 'pr-menu-actions' }, restart, leave),
    label: 'Menú del entrenamiento',
  })
  container.replaceChildren(h('main', { class: 'screen screen-match is-immersive screen-practice' }, loading, stage, menu.el))
  const input = createKeyboardMouseInput(stage)
  void module.preload?.().catch((err) => console.error('entrenamiento: no se pudo precargar el juego', err))

  const exit = (): void => navigate(routeHash('juegos', { game: module.id }), { replace: true })

  const mount = (): void => {
    game?.destroy()
    stage.replaceChildren()
    game = module.practice!(stage, { me: me!, input, options, exit })
  }

  restart.addEventListener('click', () => {
    // Sin el foco: Espacio es un mando del juego.
    restart.blur()
    if (me) mount()
  })
  leave.addEventListener('click', exit)

  const unUsers = watchUsers((list) => {
    const u = list.find((x) => x.uid === params.uid)
    if (!u || me) return
    me = { uid: u.uid, name: u.name, avatar: u.avatar, elo: ratingOf(u, module.id).elo }
    loading.remove()
    mount()
  })

  return () => {
    unUsers()
    game?.destroy()
    game = null
    input.destroy()
    menu.destroy()
  }
}
