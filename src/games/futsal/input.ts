import type { InputSource } from '../../core/contracts'
import type { PlayerInput } from './types'

/**
 * Lector de la entrada del jugador propio. `dribble` y `steal` son contadores que suben en
 * cada flanco de subida del botón (una pulsación = un número nuevo). Con `flip` (invitado,
 * que ve el campo girado 180°) los ejes cambian de signo. Las pulsaciones nunca viajan por
 * la red: cada lado simula su propio jugador con su entrada.
 */
export function createInputReader(input: InputSource, flip: boolean): () => PlayerInput {
  let dribble = 0
  let steal = 0
  let dribbleHeld = false
  let stealHeld = false
  const axis = (v: number) => (flip && v !== 0 ? -v : v)
  return () => {
    const d = input.get('dribble') > 0
    const s = input.get('steal') > 0
    if (d && !dribbleHeld) dribble++
    if (s && !stealHeld) steal++
    dribbleHeld = d
    stealHeld = s
    return { mx: axis(input.get('moveX')), my: axis(input.get('moveY')), shoot: input.get('action1') > 0, dribble, steal }
  }
}
