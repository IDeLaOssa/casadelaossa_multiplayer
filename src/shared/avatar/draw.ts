import type { Avatar } from '../../core/types'
import { AVATAR_OPTIONS } from './model'

/*
 * Dibujo por capas del avatar: personaje deportivo de frente, proporciones
 * "chibi" (cabeza grande) para que se lea bien de 48 a 160 px.
 * Todo se diseña en una caja de 100 × 100 unidades y se escala.
 *
 * Capas, de atrás a delante: sombra, pelo trasero, piernas, zapatillas,
 * pantalón, brazos, camiseta con dorsal, cuello, cabeza y cara, pelo delantero.
 */

const INK = '#1c2129'
const LINE = 1.7

type Shoe = { base: string; accent: string; sole: string; high: boolean; studs: boolean }

const SHOES: readonly Shoe[] = [
  { base: '#f6f4ee', accent: '#e63946', sole: '#d9d4c7', high: false, studs: false }, // clásicas
  { base: '#24272e', accent: '#c6f03c', sole: '#c6f03c', high: false, studs: true }, // tacos
  { base: '#e63946', accent: '#f6f4ee', sole: '#f6f4ee', high: true, studs: false }, // botas altas
  { base: '#2f6fdb', accent: '#f28c28', sole: '#f6f4ee', high: false, studs: false }, // running
]

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)))
  const r = ch((n >> 16) & 255)
  const g = ch((n >> 8) & 255)
  const b = ch(n & 255)
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const lin = (v: number): number => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function fillStroke(ctx: CanvasRenderingContext2D, fill: string): void {
  ctx.fillStyle = fill
  ctx.fill()
  ctx.stroke()
}

const HEAD = { x: 50, y: 25, r: 16.5 }

function hairBack(ctx: CanvasRenderingContext2D, style: number, color: string): void {
  if (style === 4) {
    // melena: cae por detrás hasta los hombros
    ctx.beginPath()
    ctx.moveTo(32, 24)
    ctx.quadraticCurveTo(30, 44, 35, 49)
    ctx.lineTo(65, 49)
    ctx.quadraticCurveTo(70, 44, 68, 24)
    ctx.closePath()
    fillStroke(ctx, color)
  } else if (style === 5) {
    // coleta: asoma por un lado de la cabeza
    ctx.beginPath()
    ctx.ellipse(70, 19, 6.5, 8.5, 0.5, 0, Math.PI * 2)
    fillStroke(ctx, color)
    ctx.beginPath()
    ctx.ellipse(66, 13, 2.6, 2.6, 0, 0, Math.PI * 2)
    fillStroke(ctx, shade(color, 0.35))
  }
}

function hairFront(ctx: CanvasRenderingContext2D, style: number, color: string): void {
  const { x, y, r } = HEAD
  ctx.fillStyle = color
  switch (style) {
    case 0: {
      // rapado: sombra de pelo muy corto, sin contorno
      ctx.beginPath()
      ctx.arc(x, y, r - 0.6, Math.PI * 1.06, Math.PI * 1.94)
      ctx.quadraticCurveTo(x + 6, y - r * 0.5, x, y - r * 0.52)
      ctx.quadraticCurveTo(x - 6, y - r * 0.5, x - (r - 0.6) * Math.cos(Math.PI * 0.06), y - (r - 0.6) * Math.sin(Math.PI * 0.06))
      ctx.closePath()
      ctx.globalAlpha = 0.7
      ctx.fill()
      ctx.globalAlpha = 1
      break
    }
    case 1: {
      // corto con flequillo de mechones
      ctx.beginPath()
      ctx.arc(x, y, r + 0.6, Math.PI * 1.0, Math.PI * 2.0)
      ctx.lineTo(x + r - 0.5, y - 1)
      const fringe = [
        [x + 11, y - 7], [x + 7, y - 4], [x + 3, y - 8.5], [x - 1, y - 4.5],
        [x - 5, y - 9], [x - 9, y - 5], [x - 12, y - 8], [x - r + 0.5, y - 1],
      ]
      for (const [px, py] of fringe) ctx.lineTo(px, py)
      ctx.closePath()
      fillStroke(ctx, color)
      break
    }
    case 2: {
      // cresta de pinchos
      ctx.beginPath()
      ctx.moveTo(x - r - 0.5, y - 1)
      const spikes = [
        [x - 14, y - 15], [x - 10, y - 13],
        [x - 7, y - 24], [x - 2, y - 16],
        [x + 1, y - 26], [x + 5, y - 16],
        [x + 9, y - 23], [x + 11, y - 13],
        [x + 15, y - 15], [x + r + 0.5, y - 1],
      ]
      for (const [px, py] of spikes) ctx.lineTo(px, py)
      ctx.quadraticCurveTo(x, y - 9, x - r - 0.5, y - 1)
      ctx.closePath()
      fillStroke(ctx, color)
      break
    }
    case 3: {
      // rizos: bolitas alrededor de la parte de arriba
      const blobs: Array<[number, number, number]> = [
        [x - 14, y - 1, 5], [x - 13, y - 8, 5.5], [x - 8, y - 14, 6], [x, y - 16.5, 6.3],
        [x + 8, y - 14, 6], [x + 13, y - 8, 5.5], [x + 14, y - 1, 5],
      ]
      for (const [bx, by, br] of blobs) {
        ctx.beginPath()
        ctx.arc(bx, by, br, 0, Math.PI * 2)
        fillStroke(ctx, color)
      }
      // relleno interior sin contorno para tapar las costuras
      ctx.beginPath()
      ctx.ellipse(x, y - 9, 12, 6.5, 0, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 4: {
      // melena: raya al lado y mechones que enmarcan la cara
      ctx.beginPath()
      ctx.arc(x, y, r + 1, Math.PI * 1.0, Math.PI * 2.0)
      ctx.lineTo(x + r + 1, y + 10)
      ctx.quadraticCurveTo(x + r - 3, y + 2, x + 7, y - 6)
      ctx.quadraticCurveTo(x - 2, y - 2, x - 10, y - 5)
      ctx.quadraticCurveTo(x - r + 2, y + 2, x - r - 1, y + 10)
      ctx.closePath()
      fillStroke(ctx, color)
      break
    }
    default: {
      // coleta: pelo recogido hacia atrás
      ctx.beginPath()
      ctx.arc(x, y, r + 0.6, Math.PI * 1.0, Math.PI * 2.0)
      ctx.lineTo(x + r - 1, y - 3)
      ctx.quadraticCurveTo(x, y - 11, x - r + 1, y - 3)
      ctx.closePath()
      fillStroke(ctx, color)
      break
    }
  }
}

function drawShoe(ctx: CanvasRenderingContext2D, cx: number, shoe: Shoe, flip: number): void {
  const top = shoe.high ? 82 : 86
  // cuerpo: la puntera apunta hacia fuera
  ctx.beginPath()
  ctx.moveTo(cx - 5 * flip, top)
  ctx.lineTo(cx + 4 * flip, top)
  ctx.quadraticCurveTo(cx + 10 * flip, 88, cx + 10 * flip, 92)
  ctx.lineTo(cx - 6 * flip, 92)
  ctx.closePath()
  fillStroke(ctx, shoe.base)
  // franja
  ctx.beginPath()
  ctx.moveTo(cx - 3 * flip, top + 2.2)
  ctx.lineTo(cx + 4 * flip, top + 4.5)
  ctx.lineWidth = 1.6
  ctx.strokeStyle = shoe.accent
  ctx.stroke()
  ctx.strokeStyle = INK
  ctx.lineWidth = LINE
  // suela
  roundRect(ctx, Math.min(cx - 6.5 * flip, cx + 10.5 * flip), 91.2, 17, 3, 1.4)
  fillStroke(ctx, shoe.sole)
  if (shoe.studs) {
    ctx.fillStyle = INK
    for (const dx of [-3, 2, 7]) ctx.fillRect(cx + dx * flip - 0.9, 94, 1.8, 1.6)
  }
}

/**
 * Postura opcional (para animar): cuánto se levanta cada pie (u de la caja de 100, la pierna
 * se acorta como una rodilla que se dobla vista de frente), cuánto se abre hacia fuera y el
 * balanceo de brazos (-1..1: positivo sube la mano derecha y baja la izquierda).
 */
export type AvatarPose = { lift?: [number, number]; spread?: [number, number]; arms?: number }

/**
 * Pinta el avatar dentro de la caja cuadrada (x, y, size, size) del contexto.
 * No toca el estado del contexto fuera de la llamada (save/restore).
 */
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: Avatar,
  x: number,
  y: number,
  size: number,
  pose: AvatarPose = {},
): void {
  const lift = pose.lift ?? [0, 0]
  const spread = pose.spread ?? [0, 0]
  const arms = pose.arms ?? 0
  const skin = AVATAR_OPTIONS.skins[avatar.skin] ?? AVATAR_OPTIONS.skins[0]
  const skinShade = shade(skin, -0.14)
  const shoe = SHOES[avatar.shoes] ?? SHOES[0]
  const shirt = avatar.shirt
  const shorts = avatar.shorts

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 100, size / 100)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.lineWidth = LINE
  ctx.strokeStyle = INK

  // sombra en el suelo
  ctx.beginPath()
  ctx.ellipse(50, 95, 27, 3.6, 0, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)'
  ctx.fill()

  hairBack(ctx, avatar.hair, avatar.hairColor)

  // piernas y zapatillas (con la postura: el pie levantado sube y la pierna se acorta)
  ;[38.5, 53.5].forEach((lx, i) => {
    roundRect(ctx, lx + spread[i], 70, 8, 18 - lift[i], 2)
    fillStroke(ctx, skin)
  })
  ;[42.5, 57.5].forEach((cx, i) => {
    ctx.save()
    ctx.translate(spread[i], -lift[i])
    drawShoe(ctx, cx, shoe, i === 0 ? -1 : 1)
    ctx.restore()
  })

  // pantalón: cintura y dos perneras con una muesca en el centro
  ctx.beginPath()
  ctx.moveTo(34, 63)
  ctx.lineTo(66, 63)
  ctx.lineTo(68, 78)
  ctx.lineTo(52.5, 78)
  ctx.lineTo(50, 72)
  ctx.lineTo(47.5, 78)
  ctx.lineTo(32, 78)
  ctx.closePath()
  fillStroke(ctx, shorts)
  ctx.beginPath()
  ctx.moveTo(34.5, 66)
  ctx.lineTo(33.3, 76)
  ctx.moveTo(65.5, 66)
  ctx.lineTo(66.7, 76)
  ctx.strokeStyle = luminance(shorts) > 0.5 ? shade(shorts, -0.35) : shade(shorts, 0.45)
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.strokeStyle = INK
  ctx.lineWidth = LINE

  // brazos (detrás de la camiseta) y manos
  for (const [ax, dir] of [[29, -1], [71, 1]] as const) {
    const swing = arms * dir * 4 // la mano que va adelante sube (vista de frente parece más corta)
    ctx.beginPath()
    ctx.moveTo(ax - 3, 46)
    ctx.lineTo(ax + 3, 46)
    ctx.lineTo(ax + 3 + dir * 2.5, 64 - swing)
    ctx.lineTo(ax - 3 + dir * 2.5, 64 - swing)
    ctx.closePath()
    fillStroke(ctx, skin)
    ctx.beginPath()
    ctx.arc(ax + dir * 2.5, 66 - swing, 3.6, 0, Math.PI * 2)
    fillStroke(ctx, skin)
  }

  // camiseta: cuerpo con mangas cortas
  ctx.beginPath()
  ctx.moveTo(36, 41)
  ctx.lineTo(44, 39.5)
  ctx.quadraticCurveTo(50, 44, 56, 39.5)
  ctx.lineTo(64, 41)
  ctx.lineTo(74.5, 47)
  ctx.lineTo(71.5, 54)
  ctx.lineTo(66, 52)
  ctx.lineTo(66.5, 65)
  ctx.lineTo(33.5, 65)
  ctx.lineTo(34, 52)
  ctx.lineTo(28.5, 54)
  ctx.lineTo(25.5, 47)
  ctx.closePath()
  fillStroke(ctx, shirt)

  // ribete de las mangas y del cuello
  const trim = luminance(shirt) > 0.5 ? shade(shirt, -0.3) : shade(shirt, 0.55)
  ctx.strokeStyle = trim
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(27, 50.6)
  ctx.lineTo(32.6, 52.6)
  ctx.moveTo(73, 50.6)
  ctx.lineTo(67.4, 52.6)
  ctx.stroke()
  ctx.strokeStyle = INK
  ctx.lineWidth = LINE

  // dorsal
  const num = String(Math.max(0, Math.min(99, Math.trunc(avatar.number))))
  ctx.font = `900 ${num.length > 1 ? 12.5 : 13.5}px system-ui, -apple-system, 'Segoe UI', sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = luminance(shirt) > 0.45 ? INK : '#ffffff'
  ctx.fillText(num, 50, 55.5)

  // cuello (tapa el borde del escote)
  ctx.beginPath()
  ctx.moveTo(45.5, 36)
  ctx.lineTo(45.5, 41)
  ctx.quadraticCurveTo(50, 44.5, 54.5, 41)
  ctx.lineTo(54.5, 36)
  ctx.closePath()
  fillStroke(ctx, skinShade)

  // cabeza
  const { x: hx, y: hy, r } = HEAD
  for (const ex of [hx - r + 0.5, hx + r - 0.5]) {
    ctx.beginPath()
    ctx.arc(ex, hy + 2, 3.4, 0, Math.PI * 2)
    fillStroke(ctx, skin)
  }
  ctx.beginPath()
  ctx.arc(hx, hy, r, 0, Math.PI * 2)
  fillStroke(ctx, skin)

  // cara
  ctx.fillStyle = INK
  for (const ex of [hx - 5.6, hx + 5.6]) {
    ctx.beginPath()
    ctx.ellipse(ex, hy + 2.5, 1.8, 2.3, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = 'rgba(232, 96, 96, 0.28)'
  for (const cx of [hx - 9, hx + 9]) {
    ctx.beginPath()
    ctx.ellipse(cx, hy + 7, 2.8, 1.7, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(hx, hy + 6.5, 4, Math.PI * 0.18, Math.PI * 0.82)
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.lineWidth = LINE

  hairFront(ctx, avatar.hair, avatar.hairColor)

  ctx.restore()
}
