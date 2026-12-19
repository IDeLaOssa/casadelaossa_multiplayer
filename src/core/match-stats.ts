import type { MatchStats } from './contracts'

const key = (matchId: string): string => 'match-stats:' + matchId

/** Guarda las estadísticas de la partida en este navegador (nunca van a Firestore). */
export function saveMatchStats(matchId: string, stats: MatchStats): void {
  try {
    sessionStorage.setItem(key(matchId), JSON.stringify(stats))
  } catch {
    // sessionStorage no disponible o lleno: la tabla simplemente no saldrá.
  }
}

/** Lee las estadísticas guardadas; datos ausentes o con forma rara → null. */
export function loadMatchStats(matchId: string): MatchStats | null {
  try {
    const raw = sessionStorage.getItem(key(matchId))
    if (!raw) return null
    const v: unknown = JSON.parse(raw)
    if (typeof v !== 'object' || v === null) return null
    const rows = (v as { rows?: unknown }).rows
    if (!Array.isArray(rows)) return null
    const ok = rows.every(
      (r) =>
        typeof r === 'object' && r !== null &&
        typeof r.label === 'string' && typeof r.me === 'string' && typeof r.opp === 'string',
    )
    if (!ok) return null
    return { rows: rows.map((r) => ({ label: r.label, me: r.me, opp: r.opp })) }
  } catch {
    return null
  }
}

/** Porcentaje entero («57 %»); sin total → «—». */
export function pct(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)} %` : '—'
}
