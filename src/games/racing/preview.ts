// Miniatura del circuito (canvas 2D, sin Phaser): trazado, meta y un cochecito
// dando vueltas. Se usa en las tarjetas del reto, en el aviso y en el VS.

import type { GameOption } from '../../core/contracts'
import { CAR_STYLE_LABEL, carCanvas, loadCarArt } from './car-art'
import { pointAt } from './track'
import { CIRCUIT_IDS, TRACKS, type CircuitId } from './tracks'

const ASPECT = 0.68
const ROAD: Record<string, string> = { oval: '#9aa3ad', city: '#8c939c', dirt: '#b98a56', snow: '#dfe9f2', gp: '#3a3d44' }
const BG: Record<string, string> = { oval: '#3b5a3c', city: '#4b5058', dirt: '#6b4a2b', snow: '#8aa3b8', gp: '#2e6b45' }
/** Ancho (px del lienzo, que va al doble) del icono del coche. */
const ICON_PX = 64
/** Vuelta de la miniatura, en segundos. */
const LAP_S = 6
/** Fotogramas que se espera a que el canvas llegue al DOM antes de rendirse. */
const GRACE_FRAMES = 120

export function trackPreview(id: CircuitId | 'random', opts: { animate?: boolean; px?: number } = {}): HTMLElement {
  const w = opts.px ?? 120
  const hgt = Math.round(w * ASPECT)
  if (id === 'random') {
    const el = document.createElement('div')
    el.className = 'circuit-preview circuit-random'
    el.setAttribute('role', 'img')
    el.setAttribute('aria-label', 'Al azar')
    el.style.width = `${w}px`
    el.style.height = `${hgt}px`
    el.textContent = '?'
    return el
  }
  const track = TRACKS[id]
  const canvas = document.createElement('canvas')
  canvas.className = 'circuit-preview'
  canvas.width = w * 2 // nítido en pantallas densas
  canvas.height = hgt * 2
  canvas.style.width = `${w}px`
  canvas.style.height = `${hgt}px`
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', track.name)
  // El coche de este circuito se anuncia con su nombre.
  canvas.title = CAR_STYLE_LABEL[track.car]
  // jsdom no tiene contexto 2D: sin él no se pinta (el elemento sigue valiendo).
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  // ...y se ve como icono en una esquina.
  const newIcon = () => carCanvas(track.car, 0xfacc15, 0xa16207, ICON_PX)
  let icon = newIcon()

  const { bounds: b } = track
  const pad = 14
  const k = Math.min((canvas.width - pad * 2) / (b.x1 - b.x0), (canvas.height - pad * 2) / (b.y1 - b.y0))
  const ox = (canvas.width - (b.x1 - b.x0) * k) / 2 - b.x0 * k
  const oy = (canvas.height - (b.y1 - b.y0) * k) / 2 - b.y0 * k
  const X = (x: number): number => x * k + ox
  const Y = (y: number): number => y * k + oy

  const draw = (car: number | null): void => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = BG[track.theme] ?? '#333'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    track.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))))
    ctx.closePath()
    if (track.theme === 'gp') {
      ctx.strokeStyle = '#f4f1e8'
      ctx.lineWidth = Math.max(5, track.width * k) + 3
      ctx.stroke()
    }
    ctx.strokeStyle = ROAD[track.theme] ?? '#999'
    ctx.lineWidth = Math.max(5, track.width * k)
    ctx.stroke()
    // Meta: una raya cruzada a la pista.
    const m = pointAt(track, 0)
    const nx = -Math.sin(m.angle)
    const ny = Math.cos(m.angle)
    const half = (track.width / 2) * k
    ctx.beginPath()
    ctx.moveTo(X(m.x) - nx * half, Y(m.y) - ny * half)
    ctx.lineTo(X(m.x) + nx * half, Y(m.y) + ny * half)
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.drawImage(icon, canvas.width - icon.width - 6, canvas.height - icon.height - 4)
    if (car !== null) {
      const c = pointAt(track, car * track.length)
      ctx.beginPath()
      ctx.arc(X(c.x), Y(c.y), 6, 0, Math.PI * 2)
      ctx.fillStyle = '#ffd23f'
      ctx.fill()
      ctx.strokeStyle = '#1b2028'
      ctx.lineWidth = 2
      ctx.stroke()
    }
  }
  draw(opts.animate ? 0 : null)
  void loadCarArt(track.car).then((ok) => {
    if (!ok) return
    icon = newIcon()
    if (!opts.animate) draw(null)
  })
  if (!opts.animate) return canvas

  const t0 = typeof performance !== 'undefined' ? performance.now() : 0
  let seen = false
  let waited = 0
  const frame = (): void => {
    if (canvas.isConnected) seen = true
    // Se para al quitarlo del DOM (o si nunca llega a ponerse).
    if (seen ? !canvas.isConnected : ++waited > GRACE_FRAMES) return
    const t = ((typeof performance !== 'undefined' ? performance.now() : 0) - t0) / 1000
    draw((t / LAP_S) % 1)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  return canvas
}

const choice = (id: CircuitId) => ({
  value: id,
  label: TRACKS[id].name,
  detail: TRACKS[id].tagline,
  preview: (o?: { animate?: boolean; px?: number }) => trackPreview(id, { animate: true, ...o }),
})

/** Opción «Circuito» del reto a carreras: todos los circuitos y «Al azar». */
export const circuitOption: GameOption = {
  key: 'circuit',
  label: 'Circuito',
  display: 'cards',
  choices: [
    ...CIRCUIT_IDS.map(choice),
    { value: 'random', label: 'Al azar', detail: 'Lo decide el sorteo', preview: (o) => trackPreview('random', o) },
  ],
}
