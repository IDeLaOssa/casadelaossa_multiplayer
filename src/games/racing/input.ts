import type { InputSource } from '../../core/contracts'
import type { CarInput } from './car'

/**
 * Lector de la entrada del coche propio. W/↑ (moveY −1) acelera, S/↓ (moveY +1) frena o va
 * marcha atrás, moveX gira y `action1` (Espacio) es el freno de mano. Con `autoThrottle()`
 * verdadero (pad táctil en uso) se acelera solo mientras no se frena. La entrada nunca viaja
 * por la red: cada lado simula su coche.
 */
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v))

export function createInputReader(input: InputSource, autoThrottle?: () => boolean): () => CarInput {
  return () => {
    const my = input.get('moveY')
    const braking = my > 0
    // `+ 0` convierte −0 en 0.
    const throttle = !braking && autoThrottle?.() ? 1 : -my
    return { throttle: clamp1(throttle) + 0, steer: clamp1(input.get('moveX')) + 0, handbrake: input.get('action1') > 0 }
  }
}
