// Dibujo de los coches (canvas 2D, sin Phaser). Sirve de textura en la partida y de icono en las
// tarjetas de circuito. El coche mira a +x y su caja de colisión (36 × 20 u) queda centrada en el
// lienzo, con margen para alerones y ruedas que sobresalen.

import type { CarStyle } from './track'

export const CAR_STYLE_LABEL: Record<CarStyle, string> = { f1: 'Fórmula 1', rally: 'Rally', 'rally-snow': 'Rally de invierno' }

/** Lienzo en unidades del mundo: la caja del coche (36 × 20) más margen. */
export const CAR_ART_W = 48
export const CAR_ART_H = 28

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
  // Ruedas fuera de la carrocería: las traseras más grandes.
  for (const s of [-1, 1]) {
    box(ctx, TYRE, -17, s > 0 ? 6.5 : -13, 9, 6.5, 1.5)
    box(ctx, TYRE, 9, s > 0 ? 6.5 : -12, 7, 5.5, 1.5)
  }
  // Alerón trasero y delantero (ancho).
  box(ctx, d, -23, -10, 4, 20, 1)
  box(ctx, d, 18, -13, 5, 26, 1)
  // Morro estrecho, pontones y cuerpo.
  poly(ctx, c, [[-18, -3.5], [4, -4], [22, -1.6], [22, 1.6], [4, 4], [-18, 3.5]])
  box(ctx, c, -10, -7, 18, 14, 3)
  box(ctx, d, -8, -1, 14, 2, 1)
  // Cabina abierta y casco.
  box(ctx, '#1f2937', -2, -3.4, 8, 6.8, 3)
  dot(ctx, '#f4f1e8', 1.5, 0, 2.3)
}

function drawRally(ctx: Ctx, c: string, d: string, snow: boolean): void {
  // Ruedas asomando bajo la carrocería.
  for (const s of [-1, 1]) {
    for (const wx of [-12, 8]) {
      const y = s > 0 ? 8 : -12
      box(ctx, TYRE, wx, y, 8, 4, 1.5)
      if (snow) for (let k = 0; k < 3; k++) dot(ctx, '#e5e7eb', wx + 1.5 + k * 2.5, y + 2, 0.7)
    }
  }
  // Aleta trasera.
  box(ctx, d, -21, -10, 4, 20, 1)
  box(ctx, d, -19, -7, 3, 14, 1)
  // Carrocería con faldillas.
  box(ctx, d, -16, -10.5, 32, 21, 4)
  box(ctx, c, -17, -9.5, 34, 19, 4.5)
  // Capó, luneta y techo.
  box(ctx, '#1f2937', -8, -6.5, 15, 13, 3)
  box(ctx, c, -6, -5.2, 9, 10.4, 2)
  // Dorsal.
  box(ctx, '#f4f1e8', 9, -3.4, 6, 6.8, 1.5)
  dot(ctx, d, 12, 0, 1.7)
  // Faros.
  box(ctx, '#fff7cc', 15, -8.5, 2.5, 4, 1)
  box(ctx, '#fff7cc', 15, 4.5, 2.5, 4, 1)
  if (snow) {
    // Barra de focos en el capó.
    for (const y of [-5.4, -1.8, 1.8, 5.4]) dot(ctx, '#fde68a', 16.5, y, 1.5)
    box(ctx, d, 13.5, -7.5, 1.4, 15, 0.7)
  }
}

/** Lienzo con el coche (mirando a +x), a `px` de ancho. Alto = ancho × 28/48. */
export function carCanvas(style: CarStyle, color: number, dark: number, px: number): HTMLCanvasElement {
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
  ctx.save()
  ctx.translate(2.5, 2.5)
  box(ctx, 'rgba(0,0,0,0.28)', -17, -9, 34, 18, 6)
  ctx.restore()
  if (style === 'f1') drawF1(ctx, hex(color), hex(dark))
  else drawRally(ctx, hex(color), hex(dark), style === 'rally-snow')
  ctx.restore()
  return canvas
}
