import type { Avatar } from '../../core/types'
import { INK, OUT, headPath, luminance, path, shade, type Pen } from './pen'

/*
 * Peinados del avatar (índice = Avatar.hair, mismo orden que AVATAR_OPTIONS.hairStyles).
 * Los índices se guardan en Firestore: los peinados nuevos se añaden al final.
 */

type Curl = readonly [x: number, y: number, r: number]

const BUZZ = 'M30 29C28.5 16 38 9.5 50 9.5C62 9.5 71.5 16 70 29L67.5 28C67.5 23 65 20 61 19.5C54 18 46 18 39 19.5C35 20 32.5 23 32.5 28Z'
const QUIFF = 'M29.5 30C25.5 15 34 6 47 6C55 2.2 71 7 71.5 20C72 24 71.5 27 70.5 30L67.5 27.5C67.5 23.5 65.5 20.5 62.5 19C57 22.5 49 23 43.5 18.5C44 20.5 45 22.5 46.5 24C40.5 23.5 36 22 34 24.5C32.8 26 32.5 28 32.5 30Z'
const SPIKES = 'M34.5 21L30.5 9.5L39.5 12L40.5 2.5L48 8.5L54 1.5L57.5 9L66.5 4.5L64.5 13L71 14L65.5 21.5C56 17 44 17 34.5 21Z'
const LONG_BACK = 'M31 18C23 32 24 48 28 57C33 60.5 38 59 40.5 55H59.5C62 59 67 60.5 72 57C76 48 77 32 69 18Z'
const LONG = 'M29 36C24 15 35 5.5 50 6C65 5.5 76 15 71 36C70 30 67.5 25 63.5 21C58.5 18.5 54.5 15.5 52.5 12C49 18 41 21 36 24C32.5 27 30.5 31 29 36Z'
const TAIL = 'M63 12C69 2 85 5 85.5 18C86 29 80 36 74.5 39C77 32 74 25.5 67 22.5Z'
const TIED = 'M29.5 30C25.5 14 37 6.5 50 6.5C63 6.5 74.5 14 70.5 30C68.5 23.5 63.5 19 56 18C46 17 36.5 20.5 29.5 30Z'
/** Isla de pelo sobre la frente, con el resto al uno. */
const ISLAND = 'M39.5 20.4C37.5 13.5 42.5 8.6 50 8.4C57.5 8.6 62.5 13.5 60.5 20.4C57 22.6 53.5 21.2 50 21.6C46.5 21.2 43 22.6 39.5 20.4Z'
/** Cresta ancha peinada hacia un lado. */
const SWEEP = 'M37.5 21.5C32.5 13 38 5.5 46.5 4.6C55.5 1.6 68 4.6 72 15.5C70 14.6 67.5 15 66 16.4C65.6 18.6 64.6 20.4 62.5 21.8C56 17.8 46 17.4 37.5 21.5Z'

const mirrored = (side: readonly Curl[]): Curl[] => side.flatMap(([x, y, r]) => (x === 50 ? [[x, y, r] as const] : [[x, y, r] as const, [100 - x, y, r] as const]))

const CURLS: readonly Curl[] = [
  [31, 27.7, 4.8], [29.5, 20.8, 6], [35, 14.4, 6.5], [43.5, 11.2, 6.3], [53, 11, 6.3], [62.5, 13.1, 6.5], [69.5, 19.5, 6.2], [69.5, 27.3, 4.8],
  [39, 20, 5.3], [47.5, 18.3, 5.8], [56.5, 18.3, 5.8], [63, 20.8, 4.8],
]
const TOP_CURLS: readonly Curl[] = [
  [36.5, 14.5, 5.4], [42.5, 9.6, 5.6], [50, 8.2, 5.8], [57.5, 9.4, 5.6], [63.5, 14.3, 5.4],
  [40, 19, 4.8], [46.6, 18.2, 5], [53.5, 18.2, 5], [60, 19, 4.8], [50, 13.6, 4.6],
]
const PIBE_BACK = mirrored([[23, 20, 8], [18.5, 30, 8], [20, 41, 8], [26, 50, 7], [30, 12, 8]])
const PIBE_FRONT = mirrored([[50, 9.4, 7], [40.5, 9.8, 7], [32, 15, 6.6], [28.5, 23.5, 5.6], [44.5, 15.6, 5.4], [37.5, 18.4, 5.2]])
const DINHO_BACK = mirrored([[29, 24, 6], [26.5, 33, 6.2], [26, 42.5, 6.2], [28.5, 51.5, 6], [34.5, 57, 5]])
const CUCU_BACK = mirrored([[25, 18, 7.4], [20.5, 27, 7.4], [18.5, 37, 7.4], [20, 47, 7.2], [25.5, 55.5, 6.8], [34, 58, 5.4]])
const CUCU_FRONT = mirrored([[46, 9.4, 6.4], [38.5, 11.4, 6.6], [32, 17, 6.4], [28.5, 25, 5.8], [27.6, 33.5, 5.2]])

/** Rastas: de la raíz a la punta. Primero las de arriba, que caen por detrás de las de la frente. */
const LOCS = [
  'M36 18L29.5 14', 'M38 14L32.5 7.5', 'M43 11.5L40 5.4', 'M50 10.5V4.8', 'M57 11.5L60 5.4', 'M62 14L67.5 7.5', 'M64 18L70.5 14',
  'M38.5 15L35 22', 'M44 13.5L41.8 22.5', 'M50 13L49 23', 'M56 13.5L56.8 22.5', 'M61.5 15L64.5 22',
]
const LOC_TIPS = [
  'M31.5 15.2L29.5 14', 'M34.4 9.8L32.5 7.5', 'M41 6.8L40 5.4', 'M50 7V4.8', 'M59 6.8L60 5.4', 'M65.6 9.8L67.5 7.5', 'M68.5 15.2L70.5 14',
  'M36 20L35 22', 'M42.4 20.2L41.8 22.5', 'M49.3 20.4L49 23', 'M56.6 20.2L56.8 22.5', 'M63.6 20L64.5 22',
]

const BLEACH = '#f2cf63'
const DARK_ROOT = '#4b2e1e'

/** Racimo de rizos con un único contorno exterior y un brillo por rizo. */
function curls(p: Pen, list: readonly Curl[], color: string, back = false): void {
  const { ctx } = p
  ctx.beginPath()
  for (const [x, y, r] of list) {
    ctx.moveTo(x + r, y)
    ctx.arc(x, y, r, 0, Math.PI * 2)
  }
  ctx.strokeStyle = INK
  ctx.lineWidth = OUT * 2
  ctx.stroke()
  ctx.fillStyle = back ? shade(color, -0.22) : color
  ctx.fill()
  ctx.strokeStyle = back ? color : shine(color)
  ctx.lineWidth = 1.4
  for (const [x, y, r] of list) {
    ctx.beginPath()
    ctx.arc(x, y, r * 0.55, 3.3, 5.2)
    ctx.stroke()
  }
}

const shine = (color: string): string => shade(color, luminance(color) < 0.2 ? 0.26 : 0.42)

/** Pelo que cae por detrás del cuerpo. */
export function drawHairBack(p: Pen, { hair, hairColor: color, shirt }: Avatar): void {
  switch (hair) {
    case 4:
      p.shape(LONG_BACK, color)
      p.shadow(LONG_BACK, 0, -6, 0.3)
      break
    case 5:
      p.shape(TAIL, color)
      p.shadow(TAIL, 3, 1, 0.22)
      p.line('M76 10C80 12 81.5 17 80.5 22', shine(color), 1.6)
      p.tube('M63 12L68 21', shirt, 2.6)
      break
    case 10:
      curls(p, PIBE_BACK, color, true)
      break
    case 11:
      p.shape(LONG_BACK, shade(color, -0.22))
      curls(p, DINHO_BACK, color, true)
      break
    case 12:
      p.ball(60, 8.2, 6, color)
      p.line('M57 6.2C58.5 4.4 61 4 63 5.2', shine(color), 1.5)
      break
    case 13:
      p.shape(LONG_BACK, shade(color, -0.22))
      curls(p, CUCU_BACK, color, true)
      break
  }
}

/** Pelo de la cabeza, por encima de la cara. */
export function drawHairFront(p: Pen, { hair, hairColor: color, shirt }: Avatar, skin: string): void {
  const { ctx } = p
  const light = shine(color)
  /** Pelo al uno: tiñe la cabeza sin contorno propio. */
  const buzz = (alpha: number, tint = color): void => {
    p.inside(headPath(), () => {
      ctx.globalAlpha = alpha
      ctx.fillStyle = tint
      ctx.fill(path(BUZZ))
    })
    p.outline(headPath())
  }
  const cap = (d: string, glow: string, w = 1.8): void => {
    p.shape(d, color)
    p.shadow(d, 3.2, 2.4, 0.24)
    p.line(glow, light, w)
  }
  switch (hair) {
    case 0: // rapado con dos cortes
      buzz(0.88)
      p.line('M62.5 13.8L66 19.5M59.5 12.8L62 17', skin, 1.1)
      break
    case 1: // corto
      cap(QUIFF, 'M37 14C40 10.5 45 9.5 49 9.8M54 9C59 8 64 10.5 66 14')
      break
    case 2: // cresta
      buzz(0.5)
      cap(SPIKES, 'M41 14.5L42.5 7.5M52 13.5L53.5 6.5M61 14L63.5 9', 1.6)
      break
    case 3: // rizos
      curls(p, CURLS, color)
      break
    case 4: // melena
      cap(LONG, 'M34 19C36 12.5 42 9.5 47 9.3M58 10.5C63 12 67 16.5 68 22')
      break
    case 6: // Ronaldo, Mundial 2002
      buzz(0.34)
      cap(ISLAND, 'M42 15C43.5 12 46.5 11 50 11')
      break
    case 7: { // Nico Williams: rastas con las puntas rubias
      const root = luminance(color) > 0.55 ? DARK_ROOT : color
      buzz(0.72, root)
      LOCS.forEach((d, i) => {
        p.tube(d, root, 4.2)
        p.line(LOC_TIPS[i], BLEACH, 4.2)
      })
      break
    }
    case 8: // Lamine Yamal: rizos teñidos y lados degradados
      buzz(0.62, luminance(color) > 0.55 ? DARK_ROOT : color)
      curls(p, TOP_CURLS, luminance(color) > 0.55 ? color : BLEACH)
      break
    case 9: // Neymar: cresta peinada a un lado
      buzz(0.45)
      cap(SWEEP, 'M41 13.5C43.5 9.5 48 8 53 8M57 7.6C61 7.4 64 8.6 66.5 11')
      break
    case 10: // Valderrama
      curls(p, PIBE_FRONT, color)
      break
    case 11: // Ronaldinho: melena rizada con cinta
      cap(TIED, 'M36 15.5C39.5 11.5 44 10 49 9.8M55 10C59 10.5 62 12 64.5 14.5')
      p.tube('M31 23C40 16.8 60 16.8 69 23', shirt, 2.8)
      break
    case 12: // Haaland: hacia atrás con moño
      cap(TIED, 'M36 18.5C39 13 44 10.8 48 10.4M52 16C52.5 13.5 54 12 56 11.4M61 18.5C61.5 16 62.5 14.5 64 13.8')
      break
    case 13: // Cucurella: melenón rizado con raya en medio
      curls(p, CUCU_FRONT, color)
      break
    default: // coleta
      cap(TIED, 'M34 20C37 13 43 10.3 49 10M55 11C59 11.5 62 13 64.5 15.5')
  }
}
