// Reparto del campo (sin DOM). Se busca el personaje más grande con el que
// caben todos sin que las figuras ni sus placas se pisen.
//
// Una figura es un cuadrado de lado `s` (el lienzo del avatar) del que se usa
// el centro (±FIGURE_HALF·s), con la placa bajo los pies.

export const FIGURE_HALF = 0.34
/** Dónde quedan los pies dentro del lienzo: ahí empieza la placa. */
export const FEET = 0.95

export type Box = { x: number; y: number; w: number; h: number }

export type FieldInput = {
  width: number
  height: number
  /** Franja superior reservada al cartel. */
  top: number
  me: string | null
  free: string[]
  away: string[]
  /** Quien juega: parejas o personas sueltas. */
  playing: string[][]
}

export type Zone = 'me' | 'front' | 'back' | 'side'
export type Spot = { cx: number; y: number; s: number; plateY: number; plateW: number; plateH: number; zone: Zone }
/** Icono entre los dos y cartel «Jugando» bajo sus placas. */
export type PairSpot = { uids: string[]; icon: Box; sign: Box }
export type FieldLayout = { spots: Map<string, Spot>; pairs: PairSpot[]; horizon: number }

const PAD = 8
const GAP = 8
const BOTTOM = 8
const SIGN_H = 24
const S_MAX = 280
const ME_SCALE = 1.2
const S_MIN = 40

type Cell = { w: number; s: number; ph: number; plateW: number }

/** Sitio que ocupa una persona: la figura o su placa, lo que sea más ancho. */
function cell(s: number, minW: number, maxPlate: number, twoLineUnder: number, ph: [number, number]): Cell {
  const w = Math.max(FIGURE_HALF * 2 * s, minW)
  const plateW = Math.min(w, maxPlate)
  return { w, s, plateW, ph: plateW < twoLineUnder ? ph[1] : ph[0] }
}
const frontCell = (s: number, min: number): Cell => cell(s, min, 230, 128, [32, 42])
const backCell = (s: number, min: number): Cell => cell(s, min, 180, 116, [24, 36])
const cellH = (c: Cell): number => FEET * c.s + c.ph

const spotOf = (c: Cell, cx: number, y: number, zone: Zone): Spot => ({
  cx,
  y,
  s: c.s,
  plateY: y + FEET * c.s,
  plateW: c.plateW,
  plateH: c.ph,
  zone,
})

type Side = { width: number; spots: [string, Spot][]; pairs: PairSpot[] }

/** Reparte los bloques en filas de ancho `max`, en orden. */
function pack(widths: number[], max: number): number[][] {
  const rows: number[][] = []
  let used = 0
  widths.forEach((w, i) => {
    if (rows.length && used + GAP + w <= max) {
      rows[rows.length - 1].push(i)
      used += GAP + w
    } else {
      rows.push([i])
      used = w
    }
  })
  return rows
}

/** Zona lateral de quien juega, pegada abajo a la derecha y lo más estrecha posible. */
function placeSide(p: FieldInput, s: number): Side | null {
  if (p.playing.length === 0) return { width: 0, spots: [], pairs: [] }
  const sp = Math.max(S_MIN, Math.min(160, s * 0.66))
  const c = frontCell(sp, 60)
  const iconS = Math.max(30, Math.min(64, sp * 0.36))
  const pairW = c.w * 2 + iconS + 4
  const widths = p.playing.map((b) => (b.length > 1 ? pairW : c.w))
  const bh = cellH(c) + (p.playing.some((b) => b.length > 1) ? SIGN_H + 2 : 0)
  const rowW = (row: number[]) => row.reduce((sum, i) => sum + widths[i], 0) + (row.length - 1) * GAP

  let rows: number[][] | null = null
  for (let max = Math.max(...widths); max <= p.width - 2 * PAD; max += 8) {
    const out = pack(widths, max)
    if (out.length * bh + (out.length - 1) * GAP > p.height - p.top - BOTTOM) continue
    rows = out
    break
  }
  if (!rows) return null
  const width = Math.max(...rows.map(rowW))
  const height = rows.length * bh + (rows.length - 1) * GAP

  const spots: [string, Spot][] = []
  const pairs: PairSpot[] = []
  rows.forEach((row, r) => {
    let x = p.width - PAD - width + (width - rowW(row)) / 2
    const y = p.height - BOTTOM - height + r * (bh + GAP)
    for (const i of row) {
      const uids = p.playing[i]
      const mid = x + widths[i] / 2
      x += widths[i] + GAP
      if (uids.length === 1) {
        spots.push([uids[0], spotOf(c, mid, y, 'side')])
        continue
      }
      const half = (iconS + 4 + c.w) / 2
      spots.push([uids[0], spotOf(c, mid - half, y, 'side')], [uids[1], spotOf(c, mid + half, y, 'side')])
      pairs.push({
        uids,
        icon: { x: mid - iconS / 2, y: y + sp * 0.56, w: iconS, h: Math.min(iconS, sp * 0.36) },
        sign: { x: mid - 46, y: y + cellH(c) + 2, w: 92, h: SIGN_H },
      })
    }
  })
  return { width, spots, pairs }
}

type Front = { spots: [string, Spot][]; left: number; right: number; top: number }

/** El frente: una fila, o dos con 6 o más; yo en el centro de la de delante. */
function placeFront(p: FieldInput, s: number, areaR: number, force: boolean): Front | null {
  const ids = [...(p.me ? [p.me] : []), ...p.free]
  if (ids.length === 0) return { spots: [], left: areaR / 2, right: areaR / 2, top: p.height }
  const two = ids.length >= 6 || (force && ids.length > 1)
  const first = two ? Math.ceil(ids.length / 2) : ids.length
  const rows = [ids.slice(0, first), ids.slice(first)].filter((r) => r.length)
  const avail = areaR - PAD
  const spots: [string, Spot][] = []
  let left = areaR
  let right = 0
  let bottom = p.height - BOTTOM

  for (const [r, row] of rows.entries()) {
    const mine = r === 0 && p.me !== null
    const others = mine ? row.slice(1) : row
    const me = mine ? frontCell(s * ME_SCALE, 130) : null
    const c = frontCell(s, 130)
    // En pantallas estrechas las celdas ceden antes que la altura de los personajes.
    const min = Math.max(FIGURE_HALF * 2 * s, 60)
    let other = c
    const total = (o: Cell) => others.length * o.w + (me?.w ?? 0) + (row.length - 1) * GAP
    if (total(other) > avail) other = frontCell(s, Math.max(min, (avail - (me?.w ?? 0) - (row.length - 1) * GAP) / Math.max(1, others.length)))
    if (total(other) > avail + 0.01) return null
    // A un lado y otro de mí, alternando.
    const order: [string, Cell, boolean][] = []
    others.forEach((id, i) => (i % 2 === 0 && mine ? order.unshift([id, other, false]) : order.push([id, other, false])))
    if (me) order.splice(Math.ceil(others.length / 2), 0, [row[0], me, true])
    const gap = Math.min(Math.max(GAP, s * 0.22), order.length > 1 ? GAP + (avail - total(other)) / (order.length - 1) : GAP)
    const width = order.reduce((sum, [, o]) => sum + o.w, 0) + gap * (order.length - 1)
    const before = order.findIndex(([, , isMe]) => isMe)
    const lead = before < 0 ? width / 2 : order.slice(0, before).reduce((sum, [, o]) => sum + o.w + gap, 0) + me!.w / 2
    const x0 = Math.max(PAD, Math.min(areaR - width, (PAD + areaR) / 2 - lead))
    // Todos los pies de la fila a la misma altura.
    const ph = Math.max(...order.map(([, o]) => o.ph))
    let x = x0
    for (const [id, o, isMe] of order) {
      spots.push([id, spotOf(o, x + o.w / 2, bottom - ph - FEET * o.s, isMe ? 'me' : 'front')])
      x += o.w + gap
    }
    left = Math.min(left, x0)
    right = Math.max(right, x0 + width)
    bottom -= ph + FEET * Math.max(...order.map(([, o]) => o.s)) + 6
  }
  const top = bottom + 6
  return top < p.top ? null : { spots, left, right, top }
}

/** Ausentes detrás: a los lados del frente (`split`) o por encima de él. */
function placeBack(p: FieldInput, s: number, areaR: number, front: Front, split: boolean, rows: number): [string, Spot][] | null {
  const n = p.away.length
  if (n === 0) return []
  const sb = Math.max(S_MIN, Math.min(170, s * 0.68))
  const c = backCell(sb, 60)
  const spans = split
    ? [
        [PAD, front.left - GAP],
        [front.right + GAP, areaR],
      ]
    : [[PAD, areaR]]
  const caps = spans.map(([a, b]) => Math.max(0, Math.floor((b - a + GAP) / (c.w + GAP))))
  const perRow = caps.reduce((a, b) => a + b, 0)
  if (perRow * rows < n) return null
  const used = Math.ceil(n / perRow)
  const height = used * cellH(c) + (used - 1) * 6
  const limit = split ? p.height - BOTTOM : front.top - 6
  if (p.top + height > limit) return null
  // Los pies, hacia el medio del campo: ahí está la hierba.
  const bottom = Math.min(limit, Math.max(p.top + height, p.height * 0.64))

  const out: [string, Spot][] = []
  let k = 0
  for (let r = 0; r < used; r++) {
    const count = Math.ceil((n - k) / (used - r))
    // Reparto por lados en proporción al hueco.
    const take = caps.map(() => 0)
    for (let i = 0; i < count; i++) {
      let best = -1
      take.forEach((t, j) => {
        if (t < caps[j] && (best < 0 || t / caps[j] < take[best] / caps[best])) best = j
      })
      take[best]++
    }
    const y = bottom - height + r * (cellH(c) + 6)
    spans.forEach(([a, b], j) => {
      const slot = (b - a) / take[j]
      for (let i = 0; i < take[j]; i++) out.push([p.away[k++], spotOf(c, a + slot * (i + 0.5), y, 'back')])
    })
  }
  return out
}

function attempt(p: FieldInput, s: number): FieldLayout | null {
  const side = placeSide(p, s)
  if (!side) return null
    const areaR = p.width - PAD - (side.width ? side.width + GAP * 3 : 0)
    // Con 5 o menos, en dos filas solo si en una no caben.
    const front = placeFront(p, s, areaR, false) ?? placeFront(p, s, areaR, true)
    if (!front) return null
    for (const rows of [1, 2, 3]) {
      for (const split of [true, false]) {
        const back = placeBack(p, s, areaR, front, split, rows)
        if (!back) continue
        const spots = new Map([...front.spots, ...back, ...side.spots])
        // La hierba empieza por encima de los pies de quien esté más atrás.
        const feet = Math.min(p.height * 0.54, ...[...spots.values()].map((q) => q.plateY - q.s * 0.32))
        const horizon = Math.max(p.height * 0.32, feet)
        return { spots, pairs: side.pairs, horizon }
      }
    }
  return null
}

export function fieldLayout(p: FieldInput): FieldLayout {
  for (let s = S_MAX; s > S_MIN; s -= 3) {
    const out = attempt(p, s)
    if (out) return out
  }
  // Más gente o menos campo de lo previsto: lo más pequeño, aunque se apriete.
  return attempt(p, S_MIN) ?? { spots: new Map(), pairs: [], horizon: p.height / 2 }
}
