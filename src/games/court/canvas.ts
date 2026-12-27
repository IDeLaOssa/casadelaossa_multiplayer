/**
 * El lienzo de Phaser de un juego a pantalla completa: mide lo que su contenedor (px CSS), lo
 * dibuja a la escala de `quality.ts` y mide el ritmo real de fotogramas. Al cambiar la escala el
 * tamaño CSS es el mismo: cámara, mundo visible, apuntado e indicadores no se enteran.
 */
import type * as PhaserNS from 'phaser'
import { createQuality } from './quality'

export function createAdaptiveCanvas(parent: HTMLElement) {
  const measure = () => ({ w: Math.max(1, parent.clientWidth || 800), h: Math.max(1, parent.clientHeight || 500) })
  let size = measure()
  const quality = createQuality(globalThis.devicePixelRatio || 1, size)
  const pixels = () => ({ width: Math.floor(size.w * quality.scale), height: Math.floor(size.h * quality.scale) })
  let ro: ResizeObserver | null = null
  let raf: number | null = null

  function apply(game: PhaserNS.Game) {
    const { width, height } = pixels()
    if (game.scale) game.scale.zoom = 1 / quality.scale
    game.scale?.resize(width, height)
    // Phaser no repone el estilo si con la escala 1 coincide con el lienzo: se fija aquí.
    if (game.canvas) {
      game.canvas.style.width = `${size.w}px`
      game.canvas.style.height = `${size.h}px`
    }
  }

  /** Cambiar el tamaño vacía el lienzo: se repinta y se dibuja ya, sin esperar al otro fotograma. */
  function redraw(game: PhaserNS.Game, changed: () => void) {
    apply(game)
    changed()
    if (!game.renderer || !game.scene) return
    game.renderer.preRender()
    game.scene.render(game.renderer as PhaserNS.Renderer.WebGL.WebGLRenderer)
    game.renderer.postRender()
  }

  return {
    /** Tamaño CSS del lienzo. */
    size: () => size,
    scale: () => quality.scale,
    /** Para la configuración de `Phaser.Game` (con `Scale.NONE`). */
    config: () => ({ ...pixels(), zoom: 1 / quality.scale }),
    /** Sigue al contenedor y al ritmo de fotogramas; `changed` repinta tras cambiar el lienzo. */
    watch(game: PhaserNS.Game, changed: () => void): void {
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          size = measure()
          quality.resize(size)
          redraw(game, changed)
        })
        ro.observe(parent)
      }
      if (typeof requestAnimationFrame !== 'function') return
      let last: number | null = null
      const tick = (t: number) => {
        raf = requestAnimationFrame(tick)
        const slow = last !== null && quality.frame(t - last)
        last = t
        if (slow) redraw(game, changed)
      }
      raf = requestAnimationFrame(tick)
    },
    destroy(): void {
      ro?.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
      raf = null
    },
  }
}
