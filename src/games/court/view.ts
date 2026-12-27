/**
 * Lienzo a pantalla completa del fútbol sala y del baloncesto: el canvas de Phaser sigue el tamaño
 * de su contenedor (como en las carreras) y la cámara es `courtCamera`. En el borde, una flecha
 * señala el balón y una portería (o un aro) el sitio al que ataco cuando no se ven. En horizontal,
 * los mandos se atenúan mientras tapan a mi jugador o al balón.
 */
import type * as PhaserNS from 'phaser'
import {
  cameraFocus,
  courtCamera,
  coveredControls,
  edgeArrow,
  fieldToScreen,
  goalMarker,
  leadFocus,
  markerCovered,
  type Cam,
  type Circle,
  type Goal,
  type Insets,
  type Point,
  type Rect,
  type Size,
} from './camera'

/** Un mando táctil: el elemento que se atenúa y su círculo, en px de la vista. */
export type Control = Circle & { el: Element }

/** Qué tapa la pantalla, cuánto campo enseñar y qué mandos se atenúan, para una vista de `view` px. */
export type CourtViewport = (view: Size) => { insets: Insets; minSpan: number; controls?: Control[] }

/** Lo que se ve en un fotograma, en coordenadas del campo. */
export type CourtScene = {
  /** Los pies de mi jugador y el balón: a ellos sigue la cámara. */
  me: Point
  ball: Point
  /** Hacia dónde se adelanta la cámara. */
  toward: Point
  /** Adonde ataco: se señala en el borde si no se ve. */
  goal: Goal
  /** Lo que ocupan mi jugador y el balón, para no taparlos con los mandos. */
  bodies: Rect[]
  /** Los demás cuerpos: el indicador de portería se transparenta si tapa a alguno o a `bodies`. */
  others?: Rect[]
}

const WHOLE: CourtViewport = () => ({ insets: { top: 0, right: 0, bottom: 0, left: 0 }, minSpan: Infinity })

/** `offset`: dónde está el (0, 0) del campo en la escena. */
export function createCourtView(
  parent: HTMLElement,
  field: Size,
  offset: Point,
  viewport: CourtViewport = WHOLE,
  goalKind: 'goal' | 'hoop' = 'goal',
) {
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
  const marker = document.createElement('div')
  marker.className = 'ct-goal-marker'
  marker.dataset.kind = goalKind
  marker.hidden = true
  marker.setAttribute('aria-hidden', 'true')

  return {
    /** Tamaño inicial para la configuración de `Phaser.Game` (con `Scale.NONE`). */
    config: () => ({ width: size().w * dpr, height: size().h * dpr, zoom: 1 / dpr }),
    camera: (): { cam: Cam; view: Size } | null => (cam ? { cam, view } : null),
    insets: () => insets,
    /** Coloca la cámara de la escena y los indicadores para este fotograma. */
    follow(scene: PhaserNS.Scene, { me, ball, toward, goal, bodies, others = [] }: CourtScene): Cam {
      // Los indicadores van al final del contenedor, ya vaciado por quien monta el campo.
      if (!arrow.isConnected) parent.append(arrow, marker)
      const now = performance.now()
      const v = viewport(view)
      insets = v.insets
      const focus = leadFocus(cameraFocus(me, ball), toward)
      cam = courtCamera({ view, field, focus, keep: me, prev: cam, dtMs: Math.min(100, now - lastAt), insets, minSpan: v.minSpan })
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
      const c = cam
      const toView = (b: Rect): Rect => {
        const p0 = fieldToScreen(c, view, { x: b.x0, y: b.y0 })
        const p1 = fieldToScreen(c, view, { x: b.x1, y: b.y1 })
        return { x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y }
      }
      const m = goalMarker(cam, view, insets, goal, a)
      marker.hidden = m === null
      if (m) {
        marker.dataset.side = m.side
        marker.style.left = `${m.x.toFixed(1)}px`
        marker.style.top = `${m.y.toFixed(1)}px`
        marker.classList.toggle('ct-under', markerCovered(m, [...bodies, ...others].map(toView)))
      }
      if (v.controls) {
        coveredControls(v.controls, bodies.map(toView)).forEach((covered, i) => v.controls![i]!.el.classList.toggle('ct-dim', covered))
      }
      return cam
    },
    /** Sacude la cámara ya colocada `shake` px, solo en la escena: `camera()` no cambia. */
    nudge(scene: PhaserNS.Scene, shake: Point): void {
      if (!cam) return
      scene.cameras.main.centerOn(cam.x + offset.x + shake.x / cam.zoom, cam.y + offset.y + shake.y / cam.zoom)
    },
    /** El contenedor cambia de tamaño (giro del móvil, ventana): el lienzo lo sigue. */
    watch(game: PhaserNS.Game, repaint: () => void): void {
      if (typeof ResizeObserver === 'undefined') return
      ro = new ResizeObserver(() => {
        view = size()
        game.scale?.resize(view.w * dpr, view.h * dpr)
        repaint()
      })
      ro.observe(parent)
    },
    destroy(): void {
      ro?.disconnect()
      arrow.remove()
      marker.remove()
      cam = null
    },
  }
}
