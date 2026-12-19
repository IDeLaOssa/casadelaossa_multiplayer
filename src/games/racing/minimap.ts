// Minimapa (DOM, canvas 2D): el trazado entero y un punto por coche (yo amarillo, rival rojo).

import { pointAt, type Track } from './track'

/** Ancho del minimapa (px CSS); el alto sale de la forma del circuito. */
const MAP_W = 150
const PAD = 8
/** Resolución del lienzo respecto al tamaño CSS (nítido en pantallas densas). */
const RES = 2

type Dot = { x: number; y: number }
export type Minimap = { el: HTMLElement; draw(me: Dot, rivals: Dot[]): void }

export function createMinimap(track: Track): Minimap {
  const b = track.bounds
  const bw = b.x1 - b.x0
  const bh = b.y1 - b.y0
  const cssH = Math.round(Math.min(MAP_W, Math.max(60, ((MAP_W - 2 * PAD) * bh) / bw + 2 * PAD)))
  const el = document.createElement('div')
  el.className = 'rc-minimap'
  el.setAttribute('aria-hidden', 'true')
  const canvas = document.createElement('canvas')
  canvas.width = MAP_W * RES
  canvas.height = cssH * RES
  // El tamaño CSS lo pone racing.css (más pequeño en el móvil) y conserva la proporción.
  canvas.style.aspectRatio = `${MAP_W} / ${cssH}`
  el.append(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) return { el, draw() {} }

  const k = Math.min((canvas.width - 2 * PAD * RES) / bw, (canvas.height - 2 * PAD * RES) / bh)
  const ox = (canvas.width - bw * k) / 2 - b.x0 * k
  const oy = (canvas.height - bh * k) / 2 - b.y0 * k
  const X = (x: number) => x * k + ox
  const Y = (y: number) => y * k + oy

  // El trazado se pinta una vez en un lienzo aparte; cada fotograma solo se copian y se ponen los puntos.
  const base = document.createElement('canvas')
  base.width = canvas.width
  base.height = canvas.height
  const bctx = base.getContext('2d')
  if (!bctx) return { el, draw() {} }
  bctx.lineJoin = 'round'
  bctx.lineCap = 'round'
  bctx.beginPath()
  track.pts.forEach((p, i) => (i ? bctx.lineTo(X(p.x), Y(p.y)) : bctx.moveTo(X(p.x), Y(p.y))))
  bctx.closePath()
  bctx.strokeStyle = 'rgba(0,0,0,0.55)'
  bctx.lineWidth = Math.max(7, track.width * k + 4)
  bctx.stroke()
  bctx.strokeStyle = '#e5e7eb'
  bctx.lineWidth = Math.max(4, track.width * k)
  bctx.stroke()
  const m = pointAt(track, 0)
  const nx = -Math.sin(m.angle) * Math.max(6, track.width * k)
  const ny = Math.cos(m.angle) * Math.max(6, track.width * k)
  bctx.beginPath()
  bctx.moveTo(X(m.x) - nx, Y(m.y) - ny)
  bctx.lineTo(X(m.x) + nx, Y(m.y) + ny)
  bctx.strokeStyle = '#111'
  bctx.lineWidth = 3
  bctx.stroke()

  const dot = (p: Dot, color: string, r: number) => {
    ctx.beginPath()
    ctx.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#111'
    ctx.stroke()
  }
  return {
    el,
    draw(me, rivals) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(base, 0, 0)
      for (const r of rivals) dot(r, '#ef4444', 6)
      dot(me, '#facc15', 7)
    },
  }
}
