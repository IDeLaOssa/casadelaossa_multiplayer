import type { InputSource } from '../../core/contracts'
import type { PlayerInput } from './types'

/**
 * Lector de la entrada del jugador propio. `dribble` (crossover) y `steal` (robo/tapón) son
 * contadores que suben en cada flanco de subida del botón (una pulsación = un número nuevo);
 * `shoot` es el botón de tiro mantenido (`action1`). Sin giro por lado: los dos ven la pista
 * igual, así que los ejes de pantalla son los del mundo. Las pulsaciones nunca viajan por la
 * red: cada lado simula su propio jugador con su entrada.
 */
export function createInputReader(input: InputSource): () => PlayerInput {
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
    // `+ 0` convierte −0 en 0.
    return { mx: input.get('moveX') + 0, my: input.get('moveY') + 0, shoot: input.get('action1') > 0, dribble, steal }
  }
}
