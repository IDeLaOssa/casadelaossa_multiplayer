import { beforeEach, describe, expect, it, vi } from 'vitest'
import { compressImage } from '../../src/ui/image'

const img = (width: number, height: number) => ({ width, height }) as unknown as CanvasImageSource & { width: number; height: number }
const file = (type = 'image/png') => new Blob(['x'], { type })

describe('compressImage', () => {
  // jsdom no implementa canvas: se silencia getContext
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  it('reduce una imagen de 3000×2000 a 1200×800', async () => {
    let size: [number, number] | null = null
    await compressImage(file(), {
      load: async () => img(3000, 2000),
      encode: (c) => {
        size = [c.width, c.height]
        return 'ok'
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
        return 'ok'
      },
    })
    expect(size).toEqual([600, 400])
  })

  it('usa la primera calidad que cabe', async () => {
    const qs: number[] = []
    const out = await compressImage(file(), {
      maxChars: 10,
      load: async () => img(100, 100),
      encode: (_c, q) => {
        qs.push(q)
        return q > 0.65 ? 'x'.repeat(50) : `q${q}`
      },
    })
    expect(qs).toEqual([0.85, 0.75, 0.65])
    expect(out).toBe('q0.65')
  })

  it('si ninguna cabe, falla con imagen-demasiado-grande', async () => {
    const encode = vi.fn((_c: HTMLCanvasElement, _q: number) => 'x'.repeat(50))
    await expect(compressImage(file(), { maxChars: 10, load: async () => img(100, 100), encode })).rejects.toThrow('imagen-demasiado-grande')
    expect(encode.mock.calls.map((c) => c[1])).toEqual([0.85, 0.75, 0.65, 0.55, 0.45])
  })

  it('un archivo que no es imagen falla con no-es-imagen', async () => {
    await expect(compressImage(file('text/plain'), { load: async () => img(1, 1), encode: () => 'x' })).rejects.toThrow('no-es-imagen')
  })
})
