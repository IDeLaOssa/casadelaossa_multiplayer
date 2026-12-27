import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitArt, loadArt } from '../../../src/games/court/art'

const stubImage = (fails: (src: string) => boolean) =>
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode() {
        return fails(this.src) ? Promise.reject(new Error('sin red')) : Promise.resolve()
      }
    },
  )

describe('dibujos de Blender', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('devuelve todas las imágenes por su nombre', async () => {
    stubImage(() => false)
    const art = await loadArt({ ball: 'a.webp', goal: 'b.webp' })
    expect(art?.ball.src).toBe('a.webp')
    expect(art?.goal.src).toBe('b.webp')
  })

  it('si falta una, ninguna: el juego sigue con su dibujo sencillo', async () => {
    stubImage((src) => src === 'b.webp')
    expect(await loadArt({ ball: 'a.webp', goal: 'b.webp' })).toBeNull()
  })

  it('reduce al tamaño en pantalla, con fotogramas de píxeles enteros, y nunca amplía', () => {
    vi.stubGlobal('devicePixelRatio', 1)
    const sheet = fitArt({ naturalWidth: 1152, naturalHeight: 96 } as HTMLImageElement, 22, 12)
    expect([sheet.width, sheet.height]).toEqual([36 * 12, 36])
    const small = fitArt({ naturalWidth: 100, naturalHeight: 50 } as HTMLImageElement, 400)
    expect([small.width, small.height]).toEqual([100, 50])
  })
})
