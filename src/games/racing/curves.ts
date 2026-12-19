// Utilidades para dibujar trazados como datos: esquinas redondeadas y splines.

import type { Vec } from './track'

/**
 * Polígono cerrado con cada esquina redondeada con su radio (arco de ≤ ~2° por punto).
 * Lanza si dos esquinas contiguas no caben en su tramo.
 */
export function fillet(corners: { x: number; y: number; r: number }[]): Vec[] {
  const n = corners.length
  const tang: number[] = []
  const info = corners.map((c, i) => {
    const p = corners[(i - 1 + n) % n]!
    const q = corners[(i + 1) % n]!
    let ax = p.x - c.x
    let ay = p.y - c.y
    let bx = q.x - c.x
    let by = q.y - c.y
    const la = Math.hypot(ax, ay)
    const lb = Math.hypot(bx, by)
    ax /= la
    ay /= la
    bx /= lb
    by /= lb
    const cos = Math.max(-1, Math.min(1, ax * bx + ay * by))
    const half = Math.acos(cos) / 2 // semiángulo entre los dos tramos
    const t = c.r === 0 ? 0 : c.r / Math.tan(half)
    tang.push(t)
    return { ax, ay, bx, by, half, t, la, lb }
  })
  for (let i = 0; i < n; i++) {
    const len = Math.hypot(corners[(i + 1) % n]!.x - corners[i]!.x, corners[(i + 1) % n]!.y - corners[i]!.y)
    if (tang[i]! + tang[(i + 1) % n]! > len + 1e-6) throw new Error(`fillet: las esquinas ${i} y ${(i + 1) % n} no caben`)
  }
  const out: Vec[] = []
  corners.forEach((c, i) => {
    if (c.r === 0) {
      out.push({ x: c.x, y: c.y }) // vértice sin redondear (p. ej. el punto de meta en una recta)
      return
    }
    const { ax, ay, bx, by, half, t } = info[i]!
    const start = { x: c.x + ax * t, y: c.y + ay * t }
    const end = { x: c.x + bx * t, y: c.y + by * t }
    // Centro del arco, sobre la bisectriz.
    let mx = ax + bx
    let my = ay + by
    const lm = Math.hypot(mx, my)
    mx /= lm
    my /= lm
    const dc = c.r / Math.sin(half)
    const cx = c.x + mx * dc
    const cy = c.y + my * dc
    const a0 = Math.atan2(start.y - cy, start.x - cx)
    let da = Math.atan2(end.y - cy, end.x - cx) - a0
    while (da > Math.PI) da -= 2 * Math.PI
    while (da < -Math.PI) da += 2 * Math.PI
    const steps = Math.max(2, Math.ceil(Math.abs(da) / 0.03))
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (da * k) / steps
      out.push({ x: cx + Math.cos(a) * c.r, y: cy + Math.sin(a) * c.r })
    }
  })
  return out
}

/** Spline Catmull-Rom centrípeta cerrada que pasa por todos los puntos. */
export function spline(points: Vec[], perSeg = 60): Vec[] {
  const n = points.length
  const out: Vec[] = []
  const knot = (a: Vec, b: Vec) => Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y))
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n]!
    const p1 = points[i]!
    const p2 = points[(i + 1) % n]!
    const p3 = points[(i + 2) % n]!
    const t0 = 0
    const t1 = t0 + knot(p0, p1)
    const t2 = t1 + knot(p1, p2)
    const t3 = t2 + knot(p2, p3)
    for (let k = 0; k < perSeg; k++) {
      const t = t1 + ((t2 - t1) * k) / perSeg
      const lerp = (a: Vec, b: Vec, ta: number, tb: number): Vec => {
        const u = (t - ta) / (tb - ta)
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }
      }
      const a1 = lerp(p0, p1, t0, t1)
      const a2 = lerp(p1, p2, t1, t2)
      const a3 = lerp(p2, p3, t2, t3)
      const b1 = lerp(a1, a2, t0, t2)
      const b2 = lerp(a2, a3, t1, t3)
      out.push(lerp(b1, b2, t1, t2))
    }
  }
  return out
}
