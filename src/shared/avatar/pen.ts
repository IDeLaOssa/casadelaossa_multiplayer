/* Trazos comunes del avatar: contorno de tinta, relleno plano y sombra plana. */

export const INK = '#1b2028'
/** Grosor del contorno y de los detalles interiores. */
export const OUT = 2.1
export const IN = 1.3

const HEAD = 'M50 9.5C62 9.5 70 17 70 28C70 33 69.5 36 67.5 39.5C64 45 57 47.5 50 47.5C43 47.5 36 45 32.5 39.5C30.5 36 30 33 30 28C30 17 38 9.5 50 9.5Z'

// Los trazados se crean al pintar (jsdom no tiene Path2D) y se reutilizan.
const cache = new Map<string, Path2D>()
export function path(d: string): Path2D {
  let p = cache.get(d)
  if (!p) cache.set(d, (p = new Path2D(d)))
  return p
}
export const headPath = (): Path2D => path(HEAD)

const channels = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Aclara (amount > 0) u oscurece (< 0) un color hex. */
export function shade(hex: string, amount: number): string {
  const f = (v: number): number => Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)
  return `rgb(${channels(hex).map(f).join(',')})`
}

/** Luminosidad percibida, de 0 a 1. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex)
  return (0.3 * r + 0.59 * g + 0.11 * b) / 255
}

export type Pen = ReturnType<typeof pen>

/** Pincel sobre un contexto. Los trazados se dan como `d` de SVG o como Path2D. */
export function pen(ctx: CanvasRenderingContext2D) {
  type Shape = string | Path2D
  const of = (s: Shape): Path2D => (typeof s === 'string' ? path(s) : s)
  const outline = (s: Shape, w = OUT): void => {
    ctx.strokeStyle = INK
    ctx.lineWidth = w
    ctx.stroke(of(s))
  }
  const line = (d: string, color: string, w: number): void => {
    ctx.strokeStyle = color
    ctx.lineWidth = w
    ctx.stroke(path(d))
  }
  const inside = (s: Shape, paint: () => void): void => {
    ctx.save()
    ctx.clip(of(s))
    paint()
    ctx.restore()
  }
  return {
    ctx,
    outline,
    line,
    inside,
    shape(s: Shape, fill: string, w = OUT): void {
      ctx.fillStyle = fill
      ctx.fill(of(s))
      outline(s, w)
    },
    /** Sombra plana: la parte de la forma que queda fuera al desplazarla hacia la luz. */
    shadow(s: Shape, dx: number, dy: number, alpha = 0.17): void {
      inside(s, () => {
        const q = new Path2D()
        q.rect(-50, -50, 200, 200)
        q.addPath(of(s), new DOMMatrix([1, 0, 0, 1, -dx, -dy]))
        ctx.fillStyle = `rgba(22,16,60,${alpha})`
        ctx.fill(q, 'evenodd')
      })
      outline(s)
    },
    /** Trazo grueso con contorno: brazos, piernas, dedos y rastas. */
    tube(d: string, color: string, w: number): void {
      line(d, INK, w + OUT * 2)
      line(d, color, w)
    },
    dot(cx: number, cy: number, rx: number, ry: number, fill: string): void {
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
    },
    ball(cx: number, cy: number, r: number, fill: string): void {
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = fill
      ctx.fill()
      ctx.strokeStyle = INK
      ctx.lineWidth = OUT
      ctx.stroke()
    },
  }
}
