import type { InputSource } from '../../core/contracts'
import { screenDirToWorld } from './screen'
import type { PlayerInput, Side } from './types'

/**
 * Lector de la entrada del jugador propio. `dribble` y `steal` son contadores que suben en
 * cada flanco de subida del botón (una pulsación = un número nuevo). Los ejes llegan en
 * pantalla (derecha = hacia la portería rival, arriba = arriba en pantalla) y se pasan al
 * mundo con el mismo giro con el que `mySide` ve el campo (screen.ts). Las pulsaciones nunca
 * viajan por la red: cada lado simula su propio jugador con su entrada.
 */
export function createInputReader(input: InputSource, mySide: Side): () => PlayerInput {
  let dribble = 0
  let steal = 0
  let dribbleHeld = false
  let stealHeld = false
  return () => {
    const d = input.get('dribble') > 0
    const s = input.get('steal') > 0
    if (d && !dribbleHeld) dribble++
    if (s && !stealHeld) steal++
    dribbleHeld = d
    stealHeld = s
    const m = screenDirToWorld(input.get('moveX'), input.get('moveY'), mySide)
    return { mx: m.x, my: m.y, shoot: input.get('action1') > 0, dribble, steal }
  }
}
