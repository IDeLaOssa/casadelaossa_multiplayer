import { prefersReducedMotion } from '../motion'

/**
 * Anima `el.textContent` de `from` a `to` con ease-out. Con movimiento reducido
 * escribe `to` al instante. Devuelve la función que lo cancela (deja el texto
 * donde estaba y no queda ningún frame pendiente).
 */
export function countUp(el: HTMLElement, from: number, to: number, ms: number): () => void {
  if (prefersReducedMotion() || from === to || ms <= 0) {
    el.textContent = String(to)
    return () => {}
  }
  const start = performance.now()
  let raf = 0
  const frame = (): void => {
    const t = Math.min(1, (performance.now() - start) / ms)
    const eased = 1 - (1 - t) ** 3
    el.textContent = String(Math.round(from + (to - from) * eased))
    raf = t < 1 ? requestAnimationFrame(frame) : 0
  }
  el.textContent = String(from)
  raf = requestAnimationFrame(frame)
  return () => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }
}
