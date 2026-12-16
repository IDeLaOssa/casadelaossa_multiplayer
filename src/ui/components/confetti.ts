import { prefersReducedMotion } from '../motion'

const PARTICLES = 120

type Particle = { x: number; y: number; vx: number; vy: number; size: number; color: string; rot: number; vr: number }

/**
 * Ráfaga de confeti en un canvas `.confetti` que cubre `host` y se quita solo a
 * los `ms`. Con movimiento reducido no hace nada. Devuelve la función que lo
 * cancela (quita el canvas y el frame pendiente al momento).
 */
export function launchConfetti(host: HTMLElement, colors: string[], ms = 2000): () => void {
  if (prefersReducedMotion() || colors.length === 0) return () => {}
  const canvas = document.createElement('canvas')
  canvas.className = 'confetti'
  canvas.setAttribute('aria-hidden', 'true')
  const w = (canvas.width = host.clientWidth || 320)
  const hgt = (canvas.height = host.clientHeight || 320)
  host.append(canvas)
  const ctx = canvas.getContext('2d')

  const parts: Particle[] = Array.from({ length: PARTICLES }, (_, i) => ({
    x: w / 2 + (Math.random() - 0.5) * w * 0.3,
    y: hgt * 0.35,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 11 - 3,
    size: 5 + Math.random() * 6,
    color: colors[i % colors.length]!,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.4,
  }))

  const start = performance.now()
  let raf = 0
  const stop = (): void => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    canvas.remove()
  }
  const frame = (): void => {
    const elapsed = performance.now() - start
    if (elapsed >= ms) return stop()
    if (ctx) {
      ctx.clearRect(0, 0, w, hgt)
      ctx.globalAlpha = Math.min(1, (ms - elapsed) / 400)
      for (const p of parts) {
        p.vy += 0.25
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
        ctx.restore()
      }
    }
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
  return stop
}
