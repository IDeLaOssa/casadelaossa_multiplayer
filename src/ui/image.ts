import { MENU_PHOTO_MAX, MENU_PHOTO_PREFIX } from '../core/menu-photo'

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
  let img: Loaded
  try {
    img = await load(file)
  } catch {
    // El navegador no sabe decodificarla (p. ej. HEIC): para el usuario, no es una imagen válida.
    throw new Error('no-es-imagen')
  }
  try {
    const scale = Math.min(1, maxWidth / img.width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      // Fondo blanco: el JPEG no tiene transparencia y los PNG transparentes saldrían negros.
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    for (const q of QUALITIES) {
      const out = encode(canvas, q)
      // Si el navegador no sabe codificar JPEG devuelve PNG: no sirve para las reglas.
      if (!out.startsWith(MENU_PHOTO_PREFIX)) throw new Error('formato-no-soportado')
      if (out.length <= maxChars) return out
    }
    throw new Error('imagen-demasiado-grande')
  } finally {
    // ImageBitmap guarda memoria hasta cerrarse (otras fuentes no tienen close).
    ;(img as { close?: () => void }).close?.()
  }
}
