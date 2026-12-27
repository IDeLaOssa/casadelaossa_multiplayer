/**
 * Lienzo a pantalla completa del fútbol sala y del baloncesto: el canvas de Phaser sigue el tamaño
 * de su contenedor (como en las carreras), la cámara es `courtCamera` y, con el balón fuera de la
 * vista, una flecha en el borde lo señala.
 */
import type * as PhaserNS from 'phaser'
import { cameraFocus, courtCamera, edgeArrow, type Cam, type Insets, type Point, type Size } from './camera'

/** Qué tapa la pantalla y cuánto campo enseñar, para una vista de `view` px. */
export type CourtViewport = (view: Size) => { insets: Insets; minSpan: number }

const WHOLE: CourtViewport = () => ({ insets: { top: 0, right: 0, bottom: 0, left: 0 }, minSpan: Infinity })

/** `offset`: dónde está el (0, 0) del campo en la escena. */
export function createCourtView(parent: HTMLElement, field: Size, offset: Point, viewport: CourtViewport = WHOLE) {
  // El lienzo va a la densidad de la pantalla (hasta 2×) y se ve al tamaño CSS del contenedor.
  const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
  const size = (): Size => ({ w: Math.max(1, parent.clientWidth || 800), h: Math.max(1, parent.clientHeight || 500) })
  let cam: Cam | null = null
  let view: Size = size()
  let insets: Insets = viewport(view).insets
  let lastAt = 0
  let ro: ResizeObserver | null = null
  const arrow = document.createElement('div')
  arrow.className = 'ct-ball-arrow'
  arrow.hidden = true
  arrow.setAttribute('aria-hidden', 'true')

  return {
    /** Tamaño inicial para la configuración de `Phaser.Game` (con `Scale.NONE`). */
    config: () => ({ width: size().w * dpr, height: size().h * dpr, zoom: 1 / dpr }),
    camera: (): { cam: Cam; view: Size } | null => (cam ? { cam, view } : null),
    insets: () => insets,
    /** Coloca la cámara de la escena para este fotograma. `me` y `ball`, en coordenadas del campo. */
    follow(scene: PhaserNS.Scene, me: Point, ball: Point): Cam {
      // La flecha va al final del contenedor, ya vaciado por quien monta el campo.
      if (!arrow.isConnected) parent.append(arrow)
      const now = performance.now()
      view = size()
      const v = viewport(view)
      insets = v.insets
      cam = courtCamera({ view, field, focus: cameraFocus(me, ball), keep: me, prev: cam, dtMs: Math.min(100, now - lastAt), ...v })
      lastAt = now
      scene.cameras.main.setZoom(cam.zoom * dpr)
      scene.cameras.main.centerOn(cam.x + offset.x, cam.y + offset.y)
      const a = edgeArrow(cam, view, insets, ball)
      arrow.hidden = a === null
      if (a) {
        arrow.style.left = `${a.x.toFixed(1)}px`
        arrow.style.top = `${a.y.toFixed(1)}px`
        arrow.style.transform = `translate(-50%, -50%) rotate(${a.angle}rad)`
      }
      return cam
    },
    /** El contenedor cambia de tamaño (giro del móvil, ventana): el lienzo lo sigue. */
    watch(game: PhaserNS.Game, repaint: () => void): void {
      if (typeof ResizeObserver === 'undefined') return
      ro = new ResizeObserver(() => {
        game.scale?.resize(size().w * dpr, size().h * dpr)
        repaint()
      })
      ro.observe(parent)
    },
    destroy(): void {
      ro?.disconnect()
      arrow.remove()
      cam = null
    },
  }
}
