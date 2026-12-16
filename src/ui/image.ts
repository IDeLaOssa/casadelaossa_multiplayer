import { MENU_PHOTO_MAX } from '../core/menu-photo'

type Loaded = CanvasImageSource & { width: number; height: number }

export type CompressOptions = {
  maxWidth?: number
  maxChars?: number
  encode?: (canvas: HTMLCanvasElement, quality: number) => string
  load?: (file: Blob) => Promise<Loaded>
}

const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45]

async function defaultLoad(file: Blob): Promise<Loaded> {
  return createImageBitmap(file)
}

const defaultEncode = (canvas: HTMLCanvasElement, quality: number): string => canvas.toDataURL('image/jpeg', quality)

/**
 * Reduce la imagen al ancho máximo y la codifica como JPEG bajando la calidad
 * hasta que el data URL cabe en `maxChars`.
 */
export async function compressImage(file: Blob, opts: CompressOptions = {}): Promise<string> {
  const { maxWidth = 1200, maxChars = MENU_PHOTO_MAX, encode = defaultEncode, load = defaultLoad } = opts
  if (!file.type.startsWith('image/')) throw new Error('no-es-imagen')
  const img = await load(file)
  const scale = Math.min(1, maxWidth / img.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
  for (const q of QUALITIES) {
    const out = encode(canvas, q)
    if (out.length <= maxChars) return out
  }
  throw new Error('imagen-demasiado-grande')
}
