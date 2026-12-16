import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MENU_PHOTO_PREFIX } from '../../src/core/menu-photo'
import { compressImage } from '../../src/ui/image'

const jpeg = (body: string): string => MENU_PHOTO_PREFIX + body

const img = (width: number, height: number) => ({ width, height }) as unknown as CanvasImageSource & { width: number; height: number }
const file = (type = 'image/png') => new Blob(['x'], { type })

describe('compressImage', () => {
  // jsdom no implementa canvas: se silencia getContext
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('reduce una imagen de 3000×2000 a 1200×800', async () => {
    let size: [number, number] | null = null
    await compressImage(file(), {
      load: async () => img(3000, 2000),
      encode: (c) => {
        size = [c.width, c.height]
        return jpeg('ok')
      },
    })
    expect(size).toEqual([1200, 800])
  })

  it('no amplía una imagen pequeña', async () => {
    let size: [number, number] | null = null
    await compressImage(file(), {
      load: async () => img(600, 400),
      encode: (c) => {
        size = [c.width, c.height]
        return jpeg('ok')
      },
    })
    expect(size).toEqual([600, 400])
  })

  it('usa la primera calidad que cabe', async () => {
    const qs: number[] = []
    const out = await compressImage(file(), {
      maxChars: 30,
      load: async () => img(100, 100),
      encode: (_c, q) => {
        qs.push(q)
        return q > 0.65 ? jpeg('x'.repeat(50)) : jpeg('q')
      },
    })
    expect(qs).toEqual([0.85, 0.75, 0.65])
    expect(out).toBe(jpeg('q'))
  })

  it('si ninguna cabe, falla con imagen-demasiado-grande', async () => {
    const encode = vi.fn((_c: HTMLCanvasElement, _q: number) => jpeg('x'.repeat(50)))
    await expect(compressImage(file(), { maxChars: 30, load: async () => img(100, 100), encode })).rejects.toThrow('imagen-demasiado-grande')
    expect(encode.mock.calls.map((c) => c[1])).toEqual([0.85, 0.75, 0.65, 0.55, 0.45])
  })

  it('un archivo que no es imagen falla con no-es-imagen', async () => {
    await expect(compressImage(file('text/plain'), { load: async () => img(1, 1), encode: () => jpeg('x') })).rejects.toThrow('no-es-imagen')
  })

  it('si load falla (p. ej. HEIC) se mapea a no-es-imagen', async () => {
    const load = async () => {
      throw new Error('decode')
    }
    await expect(compressImage(file('image/heic'), { load, encode: () => jpeg('x') })).rejects.toThrow('no-es-imagen')
  })

  it('rellena de blanco antes de dibujar (transparencia de PNG)', async () => {
    const calls: string[] = []
    const ctx = {
      fillStyle: '',
      fillRect: () => calls.push(`fill:${ctx.fillStyle}`),
      drawImage: () => calls.push('draw'),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    await compressImage(file(), { load: async () => img(10, 10), encode: () => jpeg('ok') })
    expect(calls).toEqual(['fill:#fff', 'draw'])
  })

  it('cierra el ImageBitmap tanto si cabe como si no', async () => {
    const close = vi.fn()
    const bitmap = { width: 10, height: 10, close } as unknown as CanvasImageSource & { width: number; height: number }
    await compressImage(file(), { load: async () => bitmap, encode: () => jpeg('ok') })
    expect(close).toHaveBeenCalledTimes(1)
    await expect(compressImage(file(), { maxChars: 5, load: async () => bitmap, encode: () => jpeg('x') })).rejects.toThrow('imagen-demasiado-grande')
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('si la salida no empieza por el prefijo JPEG falla (el navegador no sabe codificar JPEG)', async () => {
    await expect(
      compressImage(file(), { load: async () => img(10, 10), encode: () => 'data:image/png;base64,AAAA' }),
    ).rejects.toThrow('formato-no-soportado')
  })
})
