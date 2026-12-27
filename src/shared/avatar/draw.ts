import type { Avatar } from '../../core/types'
import { AVATAR_OPTIONS } from './model'
import { drawHairBack, drawHairFront } from './hair'
import { IN, INK, headPath, luminance, path, pen, shade } from './pen'

/*
 * Dibujo por capas del avatar: personaje deportivo de frente, proporciones
 * "chibi" (cabeza grande) para que se lea bien de 40 a 260 px.
 * Todo se diseña en una caja de 100 × 100 unidades y se escala.
 *
 * Capas, de atrás a delante: sombra, pelo trasero, piernas, zapatillas,
 * pantalón, brazos, camiseta con dorsal, cabeza y cara, pelo delantero.
 */

type Shoe = { base: string; accent: string; sole: string; high: boolean }

const SHOES: readonly Shoe[] = [
  { base: '#ffffff', accent: '#e63946', sole: '#dfe3ea', high: false }, // clásicas
  { base: '#2b303b', accent: '#c6f03c', sole: '#c6f03c', high: false }, // tacos
  { base: '#e63946', accent: '#ffffff', sole: '#ffffff', high: true }, // botas altas
  { base: '#2f6fdb', accent: '#ffb02e', sole: '#ffffff', high: false }, // running
]

const SHIRT = 'M39 45C44 43.5 56 43.5 61 45C68 46.5 72.5 50 75 56.5L67.5 60.5L66 58L66 69C60 70.5 40 70.5 34 69L34 58L32.5 60.5L25 56.5C27.5 50 32 46.5 39 45Z'
const SHORTS = 'M35 66H65L68.5 80.5C63 82 57 82 52.5 80.5L50 75L47.5 80.5C43 82 37 82 31.5 80.5Z'
const SHOE = 'M-5.5 85H3.5C4.5 87.5 12.5 87 12.5 92.5H-6Z'
const SHOE_HIGH = 'M-5.5 81.5H4V86.5C6 87.5 12.5 87.5 12.5 92.5H-6Z'
const SOLE = 'M-6.5 91.5H13V93C13 94.5 12 95.2 10.5 95.2H-4.5C-6 95.2 -6.5 94.5 -6.5 93Z'

/** Dígitos de camiseta: trazos en una celda de 5 × 9, iguales en todos los dispositivos. */
const DIGITS = [
  'M0 0H5V9H0Z', 'M0 1H2.5V9M0 9H5', 'M0 0H5V4.5H0V9H5', 'M0 0H5V9H0M1 4.5H5', 'M0 0V5H5M5 0V9',
  'M5 0H0V4.2H5V9H0', 'M5 0H0V9H5V4.5H0', 'M0 0H5L2 9', 'M0 0H5V9H0ZM0 4.5H5', 'M5 4.5H0V0H5V9H0',
]

/** Cejas y boca de cada gesto: riendo, sonrisa de lado, concentración y guiño. */
const BROWS = [
  'M38.5 25.2C40.5 23.8 43 23.8 45 24.8M55 24.8C57 23.8 59.5 23.8 61.5 25.2',
  'M38.5 25.2C40.5 23.8 43 23.8 45 24.8M55 23.8C57 22 59.5 22 61.5 23.8',
  'M38.5 23.8L45 26M55 26L61.5 23.8',
  'M38.5 24.2C40.5 22.8 43 22.8 45 24M55 25.8C57 25 59.5 25 61.5 26',
]
const GRIN = 'M43.8 37.8C47.5 39 52.5 39 56.2 37.8C56 42.5 53.5 44.6 50 44.6C46.5 44.6 44 42.5 43.8 37.8Z'
const SMIRK = 'M44.5 39C48 42.2 53 41.8 56.5 37.8'
const FOCUS = 'M45 40.2C48 41.6 52 41.6 55 40.2'

/**
 * Postura opcional (para animar): cuánto se levanta cada pie (u de la caja de 100, la pierna
 * se acorta como una rodilla que se dobla vista de frente), cuánto se abre hacia fuera y el
 * balanceo de brazos (-1..1: positivo sube la mano derecha y baja la izquierda). `raise`: los dos
 * brazos arriba, con las manos sobre la cabeza.
 */
export type AvatarPose = { lift?: [number, number]; spread?: [number, number]; arms?: number; raise?: boolean }

/**
 * Pinta el avatar dentro de la caja cuadrada (x, y, size, size) del contexto.
 * Sin `pose` posa para el cromo (brazos relajados, en jarra o con la V, según el dorsal);
 * con ella, aunque esté vacía, los brazos cuelgan. No toca el estado del contexto fuera
 * de la llamada (save/restore).
 */
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: Avatar,
  x: number,
  y: number,
  size: number,
  pose?: AvatarPose,
): void {
  const lift = pose?.lift ?? [0, 0]
  const spread = pose?.spread ?? [0, 0]
  const arms = pose?.arms ?? 0
  const skin = AVATAR_OPTIONS.skins[avatar.skin] ?? AVATAR_OPTIONS.skins[0]
  const darkSkin = luminance(skin) < 0.45
  const { shirt, shorts, hairColor } = avatar
  const number = Math.max(0, Math.min(99, Math.trunc(avatar.number)))
  // El gesto y la pose salen del dorsal: no hay que guardar nada más.
  const mood = ((number % 10) + Math.floor(number / 10)) % 4
  const stance = pose ? 0 : number % 3
  const p = pen(ctx)

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 100, size / 100)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  p.dot(50, 95, 27, 3.4, 'rgba(19,32,63,.24)')
  drawHairBack(p, avatar)

  // piernas, calcetines y zapatillas (el pie levantado sube y la pierna se acorta)
  const shoe = SHOES[avatar.shoes] ?? SHOES[0]
  ;[43, 57].forEach((cx, i) => {
    const kx = cx + spread[i]
    p.tube(`M${kx} 77V${86 - lift[i]}`, skin, 5.4)
    ctx.save()
    ctx.translate(kx, -lift[i])
    ctx.scale(i === 0 ? -1 : 1, 1)
    if (!shoe.high) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(-2.7, 81.5, 5.4, 6)
      p.line('M-2.7 83.3H2.7', shirt, 1.3)
    }
    p.shape(shoe.high ? SHOE_HIGH : SHOE, shoe.base)
    p.line(shoe.high ? 'M-1 84.5H4.5M-.5 87H6' : 'M0 87.5L5.5 90.2M3 86.8L8.5 89.6', shoe.accent, 1.5)
    p.shape(SOLE, shoe.sole, 1.7)
    ctx.restore()
  })

  // pantalón con franja lateral
  p.shape(SHORTS, shorts)
  p.inside(SHORTS, () => {
    const stripe = luminance(shorts) <= 0.55 ? '#ffffff' : luminance(shirt) > 0.8 ? shade(shirt, -0.3) : shirt
    p.line('M34.5 66L32.5 82M65.5 66L67.5 82', stripe, 2.6)
  })
  p.shadow(SHORTS, 3.2, -4)

  // brazos (detrás de la camiseta) y manos
  const arm = (d: string, hx: number, hy: number, swing: number): void => {
    ctx.save()
    ctx.translate(0, -swing)
    p.tube(d, skin, 5)
    p.ball(hx, hy, 4, skin)
    ctx.restore()
  }
  if (pose?.raise) {
    arm('M31 54C16 48 15 22 36 7', 37, 6, 0)
    arm('M69 54C84 48 85 22 64 7', 63, 6, 0)
  } else if (stance === 1) arm('M32 54C16 57 15 65 33 67.5', 35, 67.5, 0)
  else arm('M31 55C27 60 26 63 27.5 68', 27.5, 68.5, -arms * 4)
  if (pose?.raise) {
    // ya dibujados
  } else if (stance === 2) {
    p.tube('M80.5 40L78 33M83.5 40L86 33', skin, 3)
    arm('M69 56C79 61 83 56 82 45', 82, 43, 0)
    p.line('M80 43.5H84.5', INK, IN)
  } else arm('M69 55C73 60 74 63 72.5 68', 72.5, 68.5, arms * 4)

  // camiseta con ribetes; la sombra bajo la cabeza la separa del cuerpo
  const light = luminance(shirt) > 0.7
  const trim = !light ? '#ffffff' : luminance(shorts) > 0.7 ? '#2b303b' : shorts
  p.shape(SHIRT, shirt)
  p.inside(SHIRT, () => {
    p.line('M24 54.5L33.5 59.5M76 54.5L66.5 59.5', trim, 2.2)
    p.line('M34.5 57V71M65.5 57V71', trim, 2.6)
  })
  p.shadow(SHIRT, 3.2, -2.5)
  p.dot(50, 48.5, 11, 4.4, 'rgba(22,16,60,.2)')

  // dorsal
  const digits = [...String(number)]
  digits.forEach((d, i) => {
    ctx.save()
    ctx.translate(50 + (i - (digits.length - 1) / 2) * 8.6 - 2.7, 55.2)
    ctx.scale(1.08, 1.08)
    ctx.lineJoin = 'miter'
    ctx.lineCap = 'butt'
    p.line(DIGITS[Number(d)], luminance(shirt) > 0.55 ? INK : '#ffffff', 2.5)
    ctx.restore()
  })

  // cabeza
  p.shape('M31 27C25.5 25 25 35.5 31.5 35.5Z', skin)
  p.shape('M69 27C74.5 25 75 35.5 68.5 35.5Z', skin)
  p.line('M29.5 29.5C28 29.5 28 32.5 29.8 33M70.5 29.5C72 29.5 72 32.5 70.2 33', shade(skin, -0.3), 1.2)
  const head = headPath()
  p.shape(head, skin)
  p.shadow(head, 3.4, 2.6, darkSkin ? 0.24 : 0.13)

  // cara
  const cheek = darkSkin ? 'rgba(214,70,60,.34)' : 'rgba(240,90,90,.34)'
  p.dot(37.5, 37, 3.2, 1.9, cheek)
  p.dot(62.5, 37, 3.2, 1.9, cheek)
  const eye = (cx: number): void => {
    p.dot(cx, 31, 2.7, 3.5, INK)
    p.dot(cx - 0.9, 29.6, 1, 1.2, '#ffffff')
  }
  eye(42)
  if (mood === 3) p.line('M55 32C56.5 29.8 59.5 29.8 61 32', INK, 1.9)
  else eye(58)
  p.line(BROWS[mood], luminance(hairColor) < 0.2 || darkSkin ? INK : shade(hairColor, -0.3), 2)
  p.line('M49 34.2C49.5 35.2 50.8 35.2 51.3 34.3', shade(skin, -0.38), 1.4)
  if (mood === 0 || mood === 3) {
    const grin = path(GRIN)
    ctx.fillStyle = '#7a1f2b'
    ctx.fill(grin)
    p.inside(grin, () => {
      p.dot(50, 45, 4, 2.4, '#ef6b6b')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(43, 36, 14, 4.3)
    })
    p.outline(grin, 1.6)
  } else p.line(mood === 1 ? SMIRK : FOCUS, INK, 1.9)

  drawHairFront(p, avatar, skin)
  ctx.restore()
}
