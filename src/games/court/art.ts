// Dibujos hechos con Blender (tools/blender). Llegan después de montar la partida: mientras tanto,
// y si alguno no carga, cada juego pinta su versión sencilla.

/** Ampliación máxima habitual de la cámara: de sobra para que el dibujo no se vea borroso. */
const MAX_ZOOM = 1.6

/** Carga todas las imágenes o nada: `null` si falta alguna. */
export async function loadArt<K extends string>(urls: Record<K, string>): Promise<Record<K, HTMLImageElement> | null> {
  try {
    const loaded = await Promise.all(
      (Object.entries(urls) as [K, string][]).map(async ([key, url]) => {
        const img = new Image()
        img.src = url
        await img.decode()
        return [key, img] as const
      }),
    )
    return Object.fromEntries(loaded) as Record<K, HTMLImageElement>
  } catch {
    return null
  }
}

/**
 * Copia de `img` del tamaño al que se va a ver (`units` de ancho en el mundo). WebGL reduce mal las
 * texturas grandes (los hilos de la red parpadean): mejor reducirlas una vez, bien.
 */
export function fitArt(img: HTMLImageElement, units: number, frames = 1): HTMLCanvasElement {
  const frameW = Math.min(img.naturalWidth / frames, Math.ceil(units * MAX_ZOOM * (globalThis.devicePixelRatio || 1)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(frameW) * frames
  canvas.height = Math.round((canvas.width * img.naturalHeight) / img.naturalWidth)
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  }
  return canvas
}
