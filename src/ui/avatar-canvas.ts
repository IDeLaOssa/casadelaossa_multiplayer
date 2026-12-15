import type { Avatar } from '../core/types'
import { drawAvatar } from '../shared/avatar/draw'

/** Ajusta el canvas a la densidad de píxeles y devuelve su contexto en px CSS. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return ctx
}

/** Canvas cuadrado con el avatar de cuerpo entero. */
export function avatarCanvas(avatar: Avatar, size: number, label?: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.className = 'avatar-canvas'
  if (label) {
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', label)
  }
  const ctx = prepareCanvas(canvas, size, size)
  if (ctx) drawAvatar(ctx, avatar, 0, 0, size)
  return canvas
}
