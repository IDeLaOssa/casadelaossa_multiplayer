// Dibujo fijo del circuito en un lienzo 2D (una vez por partida): fondo del tema, franja de
// fuera de pista, pianos, pista, placas de hielo, meta a cuadros, parrilla, muros y adornos
// (gradas, edificios y agua, árboles y piedras, pinos nevados). Phaser lo usa como textura.

import { gridSlot, pointAt, project, type Track, type Vec } from './track'

/** Margen (u) alrededor del recinto: lo que se ve más allá del muro exterior. */
export const ART_MARGIN = 420
/** Lado máximo de la textura (px): cabe en las GPU de los móviles. */
const MAX_TEX = 4000

type Palette = {
  bg: string
  speck: string
  runoff: string
  road: string
  roadLine: string
  kerbA: string
  kerbB: string | null
  wall: string
  wallEdge: string
  infield: string
}

export const PALETTES: Record<Track['theme'], Palette> = {
  oval: { bg: '#3c7436', speck: '#4f8a46', runoff: '#56954b', road: '#4d525a', roadLine: '#f4f1e8', kerbA: '#f4f1e8', kerbB: '#d62828', wall: '#d9dde3', wallEdge: '#6b7280', infield: '#3f7a39' },
  city: { bg: '#5d626b', speck: '#6a7079', runoff: '#c8b88e', road: '#3f444c', roadLine: '#f4f1e8', kerbA: '#f4f1e8', kerbB: '#d62828', wall: '#eceff3', wallEdge: '#8b1d1d', infield: '#5d626b' },
  dirt: { bg: '#5b8a39', speck: '#6c9a45', runoff: '#7da64f', road: '#a87a4b', roadLine: '#8a6038', kerbA: '#6e4a2a', kerbB: null, wall: '#2b2b2b', wallEdge: '#111111', infield: '#5b8a39' },
  snow: { bg: '#e4edf4', speck: '#d3e0ea', runoff: '#f5f9fc', road: '#b8c9d8', roadLine: '#a1b6c8', kerbA: '#ffffff', kerbB: null, wall: '#c0392b', wallEdge: '#7f1d1d', infield: '#e4edf4' },
}

export const ICE_COLOR = '#9fd3ee'

export type TrackArt = { canvas: HTMLCanvasElement; x0: number; y0: number; scale: number }

/** Generador pseudoaleatorio con semilla (mulberry32): el mismo circuito sale siempre igual. */
function rng(seed: string): () => number {
  let a = 0x9e3779b9
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 0x85ebca6b)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Línea paralela a la central a distancia `d` (positiva a la derecha del avance). */
function offsetLine(t: Track, d: number, from = 0, to = t.pts.length): Vec[] {
  const n = t.pts.length
  const out: Vec[] = []
  for (let i = from; i < to; i++) {
    const p = t.pts[(i - 1 + n) % n]!
    const q = t.pts[(i + 1) % n]!
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1
    const c = t.pts[i % n]!
    out.push({ x: c.x - ((q.y - p.y) / len) * d, y: c.y + ((q.x - p.x) / len) * d })
  }
  return out
}

function polyPath(ctx: CanvasRenderingContext2D, pts: Vec[], close: boolean): void {
  ctx.beginPath()
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  if (close) ctx.closePath()
}

function inPolygon(p: Vec, poly: Vec[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!
    const b = poly[j]!
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export function drawTrackArt(t: Track): TrackArt {
  const b = t.bounds
  const x0 = b.x0 - ART_MARGIN
  const y0 = b.y0 - ART_MARGIN
  const w = b.x1 - b.x0 + 2 * ART_MARGIN
  const h = b.y1 - b.y0 + 2 * ART_MARGIN
  const scale = Math.min(1, MAX_TEX / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const ctx = canvas.getContext('2d')
  // Sin contexto 2D (jsdom) la textura queda vacía, pero existe.
  if (ctx) paint(ctx, t, { x0, y0, w, h, scale })
  return { canvas, x0, y0, scale }
}

type Frame = { x0: number; y0: number; w: number; h: number; scale: number }

function paint(ctx: CanvasRenderingContext2D, t: Track, f: Frame): void {
  const pal = PALETTES[t.theme]
  const rand = rng(t.id)
  ctx.setTransform(f.scale, 0, 0, f.scale, -f.x0 * f.scale, -f.y0 * f.scale)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const off = t.width / 2 + t.runoff
  const free = (p: Vec, clearance: number) => Math.abs(project(t, p).d) > off + clearance

  // Fondo con motas (textura de hierba, asfalto o nieve).
  ctx.fillStyle = pal.bg
  ctx.fillRect(f.x0, f.y0, f.w, f.h)
  ctx.fillStyle = pal.speck
  for (let i = 0; i < (f.w * f.h) / 2500; i++) {
    const r = 2 + rand() * 6
    ctx.globalAlpha = 0.25 + rand() * 0.35
    ctx.fillRect(f.x0 + rand() * f.w, f.y0 + rand() * f.h, r, r)
  }
  ctx.globalAlpha = 1
  if (t.theme === 'city') drawHarbour(ctx, t, f, rand)

  // Franja de fuera de pista hasta el muro, pianos y pista.
  polyPath(ctx, t.pts, true)
  ctx.strokeStyle = pal.runoff
  ctx.lineWidth = 2 * off
  ctx.stroke()
  if (t.theme === 'oval' || t.theme === 'dirt') {
    // Hierba cortada a franjas.
    ctx.setLineDash([80, 80])
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.strokeStyle = pal.kerbA
  ctx.lineWidth = t.width + 18
  ctx.stroke()
  if (pal.kerbB) {
    ctx.setLineDash([26, 26])
    ctx.strokeStyle = pal.kerbB
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.strokeStyle = pal.road
  ctx.lineWidth = t.width
  ctx.stroke()
  drawRoadTexture(ctx, t, pal, rand)

  // Placas de hielo.
  const n = t.pts.length
  for (const patch of t.patches ?? []) {
    const i0 = t.cum.findIndex((c) => c >= patch.from * t.length)
    let i1 = t.cum.findIndex((c) => c >= patch.to * t.length)
    if (i0 < 0 || patch.surface !== 'ice') continue
    if (i1 < 0) i1 = n
    const pts = t.pts.slice(i0, i1 + 1)
    polyPath(ctx, pts, false)
    ctx.strokeStyle = ICE_COLOR
    ctx.lineWidth = t.width - 6
    ctx.stroke()
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'
    ctx.lineWidth = 3
    for (const d of [-0.3, -0.05, 0.22]) {
      polyPath(ctx, offsetLine(t, d * t.width, i0 + 3, Math.max(i0 + 4, i1 - 3)), false)
      ctx.stroke()
    }
  }

  drawFinish(ctx, t)
  // Cajones de la parrilla.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 3
  for (const slot of [0, 1] as const) {
    const g = gridSlot(t, slot)
    ctx.save()
    ctx.translate(g.x, g.y)
    ctx.rotate(g.angle)
    ctx.beginPath()
    ctx.moveTo(26, -16)
    ctx.lineTo(-26, -16)
    ctx.lineTo(-26, 16)
    ctx.lineTo(26, 16)
    ctx.stroke()
    ctx.restore()
  }

  // Obstáculos (interior del óvalo) y muros.
  for (const poly of t.obstacles ?? []) {
    polyPath(ctx, poly, true)
    ctx.fillStyle = pal.infield
    ctx.fill()
  }
  ctx.strokeStyle = pal.wallEdge
  ctx.lineWidth = 12
  ctx.beginPath()
  for (const [a, c] of t.walls) {
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(c.x, c.y)
  }
  ctx.stroke()
  ctx.strokeStyle = pal.wall
  ctx.lineWidth = 7
  if (t.theme === 'snow') ctx.setLineDash([14, 10])
  ctx.stroke()
  ctx.setLineDash([])

  // Adornos fuera del recinto.
  const inObstacle = (p: Vec) => (t.obstacles ?? []).some((poly) => inPolygon(p, poly))
  if (t.theme === 'oval') drawStands(ctx, t, rand)
  const tries = Math.round((f.w * f.h) / 16000)
  for (let k = 0; k < tries; k++) {
    const p = { x: f.x0 + rand() * f.w, y: f.y0 + rand() * f.h }
    const r = rand()
    if (t.theme === 'city') {
      if (p.y > t.bounds.y1 + 40) continue // el puerto
      const bw = 70 + rand() * 120
      const bh = 70 + rand() * 120
      const corners = [p, { x: p.x + bw, y: p.y }, { x: p.x, y: p.y + bh }, { x: p.x + bw, y: p.y + bh }, { x: p.x + bw / 2, y: p.y + bh / 2 }]
      if (!corners.every((c) => free(c, 25))) continue
      drawBuilding(ctx, p.x, p.y, bw, bh, rand)
    } else if (t.theme === 'oval') {
      if (!free(p, 60) || !inObstacle(p) || r > 0.35) continue
      drawTree(ctx, p, 18 + rand() * 16, rand)
    } else if (t.theme === 'dirt') {
      if (!free(p, 45)) continue
      if (r < 0.7) drawTree(ctx, p, 20 + rand() * 22, rand)
      else drawStone(ctx, p, 6 + rand() * 12, rand)
    } else {
      if (!free(p, 40)) continue
      if (r < 0.85) drawPine(ctx, p, 22 + rand() * 20, rand)
      else drawStone(ctx, p, 8 + rand() * 10, rand)
    }
  }
}

function drawRoadTexture(ctx: CanvasRenderingContext2D, t: Track, pal: Palette, rand: () => number): void {
  if (t.theme === 'dirt' || t.theme === 'snow') {
    // Rodadas.
    ctx.strokeStyle = pal.roadLine
    ctx.globalAlpha = 0.45
    ctx.lineWidth = 10
    for (const d of [-0.24, -0.12, 0.12, 0.24]) {
      polyPath(ctx, offsetLine(t, d * t.width), true)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // Piedrecillas o grumos de nieve.
    ctx.fillStyle = t.theme === 'dirt' ? '#8f6640' : '#e9f1f7'
    for (let i = 0; i < t.pts.length * 2; i++) {
      const p = t.pts[Math.floor(rand() * t.pts.length)]!
      const r = 2 + rand() * 3
      ctx.fillRect(p.x + (rand() - 0.5) * t.width * 0.9, p.y + (rand() - 0.5) * t.width * 0.9, r, r)
    }
  } else {
    // Línea discontinua central.
    polyPath(ctx, t.pts, true)
    ctx.setLineDash([40, 50])
    ctx.strokeStyle = pal.roadLine
    ctx.globalAlpha = 0.5
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }
}

function drawFinish(ctx: CanvasRenderingContext2D, t: Track): void {
  const m = pointAt(t, 0)
  const sq = t.width / 10
  ctx.save()
  ctx.translate(m.x, m.y)
  ctx.rotate(m.angle)
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 10; k++) {
      ctx.fillStyle = (row + k) % 2 === 0 ? '#ffffff' : '#111111'
      ctx.fillRect(-sq + row * sq, -t.width / 2 + k * sq, sq, sq)
    }
  }
  ctx.restore()
}

/** Gradas en las rectas del óvalo, por fuera del muro, con el público en puntitos de color. */
function drawStands(ctx: CanvasRenderingContext2D, t: Track, rand: () => number): void {
  const n = t.pts.length
  const cx = t.pts.reduce((s, p) => s + p.x, 0) / n
  const cy = t.pts.reduce((s, p) => s + p.y, 0) / n
  const off = t.width / 2 + t.runoff + 40
  const crowd = ['#facc15', '#ef4444', '#38bdf8', '#f4f1e8', '#22c55e', '#f97316', '#a78bfa']
  const step = 22 // puntos (~220 u) por grada
  for (let i = 0; i + step < n; i += step) {
    const a = t.pts[i]!
    const c = t.pts[i + step]!
    const mid = t.pts[i + (step >> 1)]!
    const ang = Math.atan2(c.y - a.y, c.x - a.x)
    const ang2 = Math.atan2(mid.y - a.y, mid.x - a.x)
    if (Math.abs(ang - ang2) > 0.02) continue // solo en recta
    const nx = -Math.sin(ang)
    const ny = Math.cos(ang)
    // El lado de fuera es el que se aleja del centro del óvalo.
    const s = (mid.x + nx - cx) ** 2 + (mid.y + ny - cy) ** 2 > (mid.x - cx) ** 2 + (mid.y - cy) ** 2 ? 1 : -1
    const len = Math.hypot(c.x - a.x, c.y - a.y) - 20
    ctx.save()
    ctx.translate(mid.x + nx * s * off, mid.y + ny * s * off)
    ctx.rotate(ang)
    if (s < 0) ctx.scale(1, -1)
    ctx.fillStyle = 'rgba(0,0,0,0.3)'
    ctx.fillRect(-len / 2 + 6, 6, len, 150)
    ctx.fillStyle = '#9aa1ab'
    ctx.fillRect(-len / 2, 0, len, 150)
    for (let row = 0; row < 6; row++) {
      ctx.fillStyle = row % 2 ? '#7c838d' : '#8b929c'
      ctx.fillRect(-len / 2, 8 + row * 22, len, 18)
      for (let x = -len / 2 + 6; x < len / 2 - 6; x += 9) {
        if (rand() < 0.2) continue
        ctx.fillStyle = crowd[Math.floor(rand() * crowd.length)]!
        ctx.beginPath()
        ctx.arc(x + rand() * 3, 17 + row * 22, 3.5, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    // Tejado.
    ctx.fillStyle = '#e5e7eb'
    ctx.fillRect(-len / 2, 140, len, 14)
    ctx.restore()
  }
}

function drawBuilding(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rand: () => number): void {
  const roofs = ['#d9c7a7', '#c96f4a', '#e8dccb', '#b6a48a', '#f0e6d6', '#c4553a', '#9fa7b3']
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fillRect(x + 10, y + 10, w, h)
  ctx.fillStyle = roofs[Math.floor(rand() * roofs.length)]!
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 4
  ctx.strokeRect(x + 2, y + 2, w - 4, h - 4)
  // Aparatos y terrazas en el tejado.
  ctx.fillStyle = 'rgba(60,60,60,0.45)'
  for (let i = 0; i < 3; i++) {
    if (rand() < 0.4) continue
    ctx.fillRect(x + 10 + rand() * (w - 34), y + 10 + rand() * (h - 34), 14 + rand() * 10, 12 + rand() * 8)
  }
  if (rand() < 0.3) {
    ctx.fillStyle = '#3aa76d'
    ctx.beginPath()
    ctx.arc(x + w * 0.7, y + h * 0.35, Math.min(w, h) * 0.14, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** Puerto de Mónaco: agua bajo el circuito, con muelle y yates. */
function drawHarbour(ctx: CanvasRenderingContext2D, t: Track, f: Frame, rand: () => number): void {
  const top = t.bounds.y1 + 60
  const g = ctx.createLinearGradient(0, top, 0, f.y0 + f.h)
  g.addColorStop(0, '#2f7fb0')
  g.addColorStop(1, '#1d5a85')
  ctx.fillStyle = g
  ctx.fillRect(f.x0, top, f.w, f.y0 + f.h - top)
  ctx.fillStyle = '#d9d2c0'
  ctx.fillRect(f.x0, top - 12, f.w, 14)
  // Pantalanes y yates amarrados.
  for (let x = f.x0 + 120; x < f.x0 + f.w - 120; x += 260) {
    ctx.fillStyle = '#c8b89a'
    ctx.fillRect(x, top, 10, 150)
    for (let k = 0; k < 3; k++) {
      if (rand() < 0.25) continue
      const by = top + 30 + k * 42
      const side = rand() < 0.5 ? -1 : 1
      const bx = x + 5 + side * 34
      ctx.save()
      ctx.translate(bx, by)
      ctx.fillStyle = 'rgba(0,0,0,0.25)'
      ctx.beginPath()
      ctx.ellipse(4, 4, 28, 10, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fbfbfb'
      ctx.beginPath()
      ctx.ellipse(0, 0, 28, 10, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#9cc7e0'
      ctx.fillRect(-8, -4, 14, 8)
      ctx.restore()
    }
  }
  // Brillos en el agua.
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.lineWidth = 3
  for (let i = 0; i < f.w / 30; i++) {
    const x = f.x0 + rand() * f.w
    const y = top + 170 + rand() * Math.max(10, f.y0 + f.h - top - 180)
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 18 + rand() * 20, y)
    ctx.stroke()
  }
}

function drawTree(ctx: CanvasRenderingContext2D, p: Vec, r: number, rand: () => number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.28)'
  ctx.beginPath()
  ctx.arc(p.x + r * 0.35, p.y + r * 0.35, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = rand() < 0.5 ? '#2f5f2a' : '#2a5326'
  ctx.beginPath()
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(140,190,90,0.45)'
  ctx.beginPath()
  ctx.arc(p.x - r * 0.3, p.y - r * 0.3, r * 0.5, 0, Math.PI * 2)
  ctx.fill()
}

function drawStone(ctx: CanvasRenderingContext2D, p: Vec, r: number, rand: () => number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.25)'
  ctx.beginPath()
  ctx.ellipse(p.x + 3, p.y + 3, r * 1.2, r, rand() * Math.PI, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#8d9196'
  ctx.beginPath()
  ctx.ellipse(p.x, p.y, r * 1.2, r, rand() * Math.PI, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(255,255,255,0.25)'
  ctx.beginPath()
  ctx.arc(p.x - r * 0.3, p.y - r * 0.3, r * 0.4, 0, Math.PI * 2)
  ctx.fill()
}

/** Pino nevado visto desde arriba: estrella verde oscura con nieve encima. */
function drawPine(ctx: CanvasRenderingContext2D, p: Vec, r: number, rand: () => number): void {
  const star = (rad: number) => {
    ctx.beginPath()
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8 + rand() * 0.1
      const rr = i % 2 === 0 ? rad : rad * 0.62
      i ? ctx.lineTo(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr) : ctx.moveTo(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr)
    }
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = 'rgba(60,80,100,0.25)'
  ctx.beginPath()
  ctx.arc(p.x + r * 0.4, p.y + r * 0.4, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#1f4a34'
  star(r)
  ctx.fillStyle = '#2c6046'
  star(r * 0.66)
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  star(r * 0.38)
}
