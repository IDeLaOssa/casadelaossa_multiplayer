import { matchStateOk, parseScore } from './protocol'
import type { Side } from './types'

// sessionStorage puede no existir o fallar (modo privado): entonces se sigue sin él.
export function storageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(k)
  } catch {
    return null
  }
}
export function storageSet(k: string, v: string): void {
  try {
    sessionStorage.setItem(k, v)
  } catch {
    /* sin almacenamiento */
  }
}
export function storageRemove(k: string): void {
  try {
    sessionStorage.removeItem(k)
  } catch {
    /* sin almacenamiento */
  }
}

/** Marcador, reloj y canasta de oro del anfitrión: lo que sobrevive a su recarga. */
export type MatchState = { score: Record<Side, number>; clockMs: number; golden: boolean }

/** Estado guardado por el anfitrión, si es posible (mismas reglas que un `resume`). */
export function loadMatchState(k: string): MatchState | null {
  try {
    const v = JSON.parse(storageGet(k) ?? 'null') as Record<string, unknown> | null
    if (!v || typeof v !== 'object') return null
    const score = parseScore(v.score)
    if (!score || !matchStateOk(score, v.clockMs, v.golden)) return null
    return { score, clockMs: v.clockMs as number, golden: v.golden as boolean }
  } catch {
    return null
  }
}

/**
 * Canasta vista por el invitado y sin confirmar: `expect` = puntos de `by` con los que queda
 * confirmada; `poss` = hseq del saque que la siguió.
 */
export type PendingBasket = { n: number; by: Side; points: 2 | 3; expect: number; poss: number }

export function loadPending(k: string): PendingBasket[] {
  try {
    const v = JSON.parse(storageGet(k) ?? '[]') as unknown
    if (!Array.isArray(v)) return []
    const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0
    return v
      .filter(
        (g) =>
          g && typeof g === 'object' && ok(g.n) && ok(g.expect) && ok(g.poss) && (g.points === 2 || g.points === 3) && (g.by === 'host' || g.by === 'guest'),
      )
      .map((g) => ({ n: g.n as number, by: g.by as Side, points: g.points as 2 | 3, expect: g.expect as number, poss: g.poss as number }))
  } catch {
    return []
  }
}
