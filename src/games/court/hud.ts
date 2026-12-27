/** Piezas de HUD comunes: reloj, indicador de conexión, rótulo de ayuda y medidas de la pantalla. */
import { courtViewport } from './camera'
import type { CourtViewport } from './view'

/** El rótulo de los controles se enseña este rato y desaparece (ms). */
export const HELP_MS = 5000
/** Cada cuánto se vuelve a medir qué tapa la pantalla (ms): medir en cada fotograma fuerza el diseño. */
const MEASURE_MS = 500

/** El indicador pasa a «aviso» a partir de este ping (ms). */
const NET_WARN_MS = 120
/** …y a «malo» a partir de este. */
const NET_BAD_MS = 250

const TRANSPORT_LABEL = { p2p: 'Directa', relay: 'Relé', store: 'Firestore' } as const

/** m:ss, redondeando hacia arriba (el reloj marca «3:00» hasta que pasa el primer segundo). */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** «Directa · 40 ms», «TURN · …», «Relé · —» (sin medida todavía). */
export function netText(
  transport: 'p2p' | 'relay' | 'store',
  route: 'direct' | 'turn' | null,
  rttMs: number | null,
): string {
  const label = transport === 'p2p' && route === 'turn' ? 'TURN' : TRANSPORT_LABEL[transport]
  return rttMs === null ? `${label} · —` : `${label} · ${rttMs} ms`
}

export function netLevel(rttMs: number | null): 'ok' | 'warn' | 'bad' {
  return rttMs === null || rttMs < NET_WARN_MS ? 'ok' : rttMs < NET_BAD_MS ? 'warn' : 'bad'
}

/** Qué tapan el marcador y los botones táctiles sobre `stage`, medido en el DOM. */
export function measureViewport(stage: HTMLElement, score: HTMLElement, pad: HTMLElement): CourtViewport {
  let cache: { at: number; key: string; value: ReturnType<CourtViewport> } | null = null
  return (view) => {
    const at = performance.now()
    const key = `${view.w}×${view.h}`
    if (cache && cache.key === key && at - cache.at < MEASURE_MS) return cache.value
    const top = stage.getBoundingClientRect().top
    const actions = pad.querySelector('.ct-actions')?.getBoundingClientRect()
    const value = courtViewport({
      view,
      touch: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
      scoreBottom: score.getBoundingClientRect().bottom - top,
      controlsTop: actions && actions.height > 0 ? actions.top - top - 8 : null,
    })
    cache = { at, key, value }
    return value
  }
}
