// Dibujo de los coches (canvas 2D, sin Phaser). Sirve de textura en la partida y de icono en las
// tarjetas de circuito. El coche mira a +x y su caja de colisión (36 × 20 u) queda centrada en el
// lienzo, con margen para alerones y ruedas que sobresalen.

import { loadArt } from '../court/art'
import f1Mine from './assets/f1-mine.webp'
import f1Rival from './assets/f1-rival.webp'
import rallyMine from './assets/rally-mine.webp'
import rallyRival from './assets/rally-rival.webp'
import snowMine from './assets/rally-snow-mine.webp'
import snowRival from './assets/rally-snow-rival.webp'
import type { CarStyle } from './track'

export const CAR_STYLE_LABEL: Record<CarStyle, string> = { f1: 'Fórmula 1', rally: 'Rally', 'rally-snow': 'Rally de invierno' }

/** Lienzo en unidades del mundo: la caja del coche (36 × 20) más margen. */
export const CAR_ART_W = 48
export const CAR_ART_H = 28

/** Los dibujos de Blender, por estilo y color del equipo (amarillo, rojo). */
const ART_URL: Record<CarStyle, Record<string, string>> = {
  f1: { facc15: f1Mine, ef4444: f1Rival },
  rally: { facc15: rallyMine, ef4444: rallyRival },
  'rally-snow': { facc15: snowMine, ef4444: snowRival },
}
const art: Partial<Record<CarStyle, Record<string, HTMLImageElement>>> = {}

/** Carga los coches de `style`; desde entonces `carCanvas` los usa. `false` si no se pudo (se queda el dibujo sencillo). */
export async function loadCarArt(style: CarStyle): Promise<boolean> {
  art[style] ??= (await loadArt(ART_URL[style])) ?? undefined
  return !!art[style]
}

const hex = (n: number): string => '#' + n.toString(16).padStart(6, '0')

type Ctx = CanvasRenderingContext2D

function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function box(ctx: Ctx, fill: string, x: number, y: number, w: number, h: number, r = 1): void {
  rrect(ctx, x, y, w, h, r)
  ctx.fillStyle = fill
  ctx.fill()
}

function poly(ctx: Ctx, fill: string, pts: [number, number][]): void {
  ctx.beginPath()
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
}

function dot(ctx: Ctx, fill: string, x: number, y: number, r: number): void {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
}

const TYRE = '#15171b'

function drawF1(ctx: Ctx, c: string, d: string): void {
  // Ruedas descubiertas, bien fuera de la carrocería.
  for (const s of [-1, 1]) {
    box(ctx, TYRE, -17, s > 0 ? 5.5 : -13, 9, 7.5, 1.5)
    box(ctx, TYRE, 9, s > 0 ? 5.5 : -13, 7, 7.5, 1.5)
  }
  // Alerones anchos que sobresalen mucho más que el cuerpo (y que la insignia del avatar).
  box(ctx, d, -23.5, -13.5, 5, 27, 1)
  box(ctx, d, 18, -13.5, 5.5, 27, 1)
  box(ctx, c, 19, -1.5, 4, 3, 0.5)
  // Cuerpo muy estrecho: morro afilado y pontones pequeños.
  poly(ctx, c, [[-19, -3], [4, -3.4], [23, -1], [23, 1], [4, 3.4], [-19, 3]])
  box(ctx, c, -9, -5.5, 16, 11, 3)
  box(ctx, d, -8, -0.8, 14, 1.6, 0.8)
  box(ctx, '#1f2937', -2.5, -3.4, 7, 6.8, 3)
}

function drawRally(ctx: Ctx, c: string, d: string, snow: boolean): void {
  const roof = snow ? '#f8fafc' : d
  // Ruedas asomando bajo la carrocería.
  for (const s of [-1, 1]) {
    for (const wx of [-12.5, 8.5]) {
      const y = s > 0 ? 8.2 : -12.4
      box(ctx, TYRE, wx, y, 8, 4.2, 1.5)
      if (snow) for (let k = 0; k < 3; k++) dot(ctx, '#e5e7eb', wx + 1.5 + k * 2.5, y + 2.1, 0.8)
    }
  }
  // Alerón trasero grande.
  box(ctx, d, -23, -10.5, 5, 21, 1)
  box(ctx, d, -19, -8, 3, 3, 0.5)
  box(ctx, d, -19, 5, 3, 3, 0.5)
  // Carrocería ancha y cuadrada, con faldillas.
  box(ctx, d, -17, -10.8, 34, 21.6, 3)
  box(ctx, c, -17.5, -9.8, 35, 19.6, 3.5)
  // Techo de otro color (más grande que la insignia) y luneta.
  box(ctx, '#1f2937', -12.5, -8.8, 23, 17.6, 3)
  box(ctx, roof, -11, -7.6, 18.5, 15.2, 2.5)
  if (snow) {
    // Franja blanca por el capó y el techo.
    box(ctx, '#f8fafc', -17, -1.2, 34, 2.4, 0.5)
    // Barra de focos grande que cruza el capó.
    box(ctx, '#1f2937', 11.5, -9, 4.5, 18, 1)
    for (const y of [-7, -3.5, 0, 3.5, 7]) dot(ctx, '#fde68a', 14, y, 1.5)
  } else {
    // Dorsal blanco en el capó.
    box(ctx, '#f4f1e8', 11.5, -3.2, 5, 6.4, 1.2)
  }
  box(ctx, '#fff7cc', 16.5, -9.5, 1.6, 3.6, 0.6)
  box(ctx, '#fff7cc', 16.5, 5.9, 1.6, 3.6, 0.6)
}

/** Lienzo con el coche (mirando a +x), a `px` de ancho. Alto = ancho × 28/48. */
export function carCanvas(style: CarStyle, color: number, dark: number, px: number, shadow = true): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = px
  canvas.height = Math.max(1, Math.round((px * CAR_ART_H) / CAR_ART_W))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const k = canvas.width / CAR_ART_W
  ctx.save()
  ctx.scale(k, k)
  ctx.translate(CAR_ART_W / 2, CAR_ART_H / 2)
  // Sombra suave.
  if (shadow) {
    ctx.save()
    ctx.translate(2.5, 2.5)
    box(ctx, 'rgba(0,0,0,0.28)', -17, -9, 34, 18, 6)
    ctx.restore()
  }
  const img = art[style]?.[color.toString(16)]
  if (img) {
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, -CAR_ART_W / 2, -CAR_ART_H / 2, CAR_ART_W, CAR_ART_H)
  } else if (style === 'f1') drawF1(ctx, hex(color), hex(dark))
  else drawRally(ctx, hex(color), hex(dark), style === 'rally-snow')
  ctx.restore()
  return canvas
}

/** Margen (u) del lienzo del fantasma para el contorno. */
export const GHOST_PAD = 2
/** Grosor (u) del contorno. */
const GHOST_LINE = 1.2
const GHOST_EDGE = '#f8fafc'

/** El coche del fantasma: sin sombra y con un contorno claro fino, para que se vea sobre el asfalto. */
export function ghostCanvas(style: CarStyle, color: number, dark: number, px: number): HTMLCanvasElement {
  const k = px / CAR_ART_W
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((CAR_ART_W + 2 * GHOST_PAD) * k)
  canvas.height = Math.round((CAR_ART_H + 2 * GHOST_PAD) * k)
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const car = carCanvas(style, color, dark, px, false)
  const at = GHOST_PAD * k
  // La silueta, desplazada en ocho direcciones y teñida de claro; encima, el coche.
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    ctx.drawImage(car, at + Math.cos(a) * GHOST_LINE * k, at + Math.sin(a) * GHOST_LINE * k)
  }
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = GHOST_EDGE
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(car, at, at)
  return canvas
}
