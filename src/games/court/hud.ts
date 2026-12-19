/** Piezas de HUD comunes al fútbol sala y al baloncesto: reloj e indicador de conexión. */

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
