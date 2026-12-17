import type { Avatar } from '../../core/types'
import { drawAvatar, type AvatarPose } from '../../shared/avatar/draw'

export type Team = 'mine' | 'rival'

/** Lado del lienzo de cada textura (px): sobra para la pista escalada a pantalla completa. */
const TEX_PX = 160

const DEFAULTS: Record<Team, Avatar> = {
  mine: { skin: 1, hair: 1, hairColor: '#4b2e1e', shirt: '#f4c430', shorts: '#1d3557', number: 10, shoes: 0 },
  rival: { skin: 3, hair: 3, hairColor: '#1f1a17', shirt: '#e63946', shorts: '#f4f1e8', number: 7, shoes: 1 },
}

/** Avatar de un jugador sin avatar: fijo, con la camiseta del color de su equipo (tú amarillo, rival rojo). */
export function defaultAvatar(team: Team): Avatar {
  return { ...DEFAULTS[team] }
}

/**
 * Lienzo con el avatar de cuerpo entero en una postura. Con `gloves` (porteros) los brazos van
 * quietos y se pintan guantes.
 */
export function avatarCanvas(
  avatar: Avatar,
  opts: { gloves?: boolean; pose?: AvatarPose; px?: number } = {},
): HTMLCanvasElement {
  const { gloves = false, pose = {}, px = TEX_PX } = opts
  const canvas = document.createElement('canvas')
  canvas.width = px
  canvas.height = px
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  drawAvatar(ctx, avatar, 0, 0, px, gloves ? { ...pose, arms: 0 } : pose)
  if (gloves) {
    const k = px / 100
    ctx.save()
    ctx.scale(k, k)
    ctx.lineWidth = 1.7
    ctx.strokeStyle = '#1c2129'
    ctx.fillStyle = '#f6f4ee'
    for (const hx of [26.5, 73.5]) {
      ctx.beginPath()
      ctx.arc(hx, 66, 4.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
  }
  return canvas
}
