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
const S_MAX = 250
/** Tope de mi figura, también cuando estoy solo. */
const ME_MAX = 290
const ME_SCALE = 1.2
const S_MIN = 40
/** Último recurso cuando ni con S_MIN caben todos. */
const S_TINY = 12
/** Mientras quepan a este ancho por persona, el frente va en una sola fila. */
const ROW_SLOT = 190
/** En dos filas se reparten hasta aquí de centro a centro. */
const SLOT_MAX = 260
/** Placa de una línea: en pareja, «Jugando» lo dice el cartel. */
const PAIR_PLATE = 26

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

/** Un lateral de quien juega: `width` 0 si en ese lado no hay nadie. */
type Side = { width: number; top: number; spots: [string, Spot][]; pairs: PairSpot[] }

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

/** Zona de quien juega en un lado, pegada abajo al borde y lo más estrecha posible. */
function placeSide(p: FieldInput, s: number, blocks: string[][], edge: 'left' | 'right'): Side | null {
  if (blocks.length === 0) return { width: 0, top: p.height, spots: [], pairs: [] }
  const sp = Math.max(Math.min(S_MIN, s), Math.min(160, s * 0.66))
  const solo = frontCell(sp, s < S_MIN ? 44 : 60)
  const half: Cell = { ...solo, ph: PAIR_PLATE }
  const iconS = Math.max(30, Math.min(64, sp * 0.36))
  const widths = blocks.map((b) => (b.length > 1 ? half.w * 2 + iconS + 4 : solo.w))
  const heights = blocks.map((b) => (b.length > 1 ? cellH(half) + 2 + SIGN_H : cellH(solo)))
  const rowW = (row: number[]) => row.reduce((sum, i) => sum + widths[i], 0) + (row.length - 1) * GAP
  const rowH = (row: number[]) => Math.max(...row.map((i) => heights[i]))
  const sum = (rows: number[][]) => rows.reduce((t, row) => t + rowH(row), 0) + (rows.length - 1) * GAP

  let rows: number[][] | null = null
  // Cada lado deja sitio para mí en el centro.
  const widest = (p.width - frontCell(Math.min(ME_MAX, s * ME_SCALE), 60).w) / 2 - PAD - GAP * 2
  for (let max = Math.max(...widths); max <= widest; max += 8) {
    const out = pack(widths, max)
    if (sum(out) > p.height - p.top - BOTTOM) continue
    rows = out
    break
  }
  if (!rows) return null
  const width = Math.max(...rows.map(rowW))
  const top = p.height - BOTTOM - sum(rows)

  const spots: [string, Spot][] = []
  const pairs: PairSpot[] = []
  let y = top
  for (const row of rows) {
    let x = (edge === 'right' ? p.width - PAD - width : PAD) + (width - rowW(row)) / 2
    for (const i of row) {
      const uids = blocks[i]
      const mid = x + widths[i] / 2
      x += widths[i] + GAP
      if (uids.length === 1) {
        spots.push([uids[0], spotOf(solo, mid, y, 'side')])
        continue
      }
      const apart = (iconS + 4 + half.w) / 2
      spots.push([uids[0], spotOf(half, mid - apart, y, 'side')], [uids[1], spotOf(half, mid + apart, y, 'side')])
      pairs.push({
        uids,
        icon: { x: mid - iconS / 2, y: y + sp * 0.56, w: iconS, h: Math.min(iconS, sp * 0.36) },
        sign: { x: mid - 46, y: y + cellH(half) + 2, w: 92, h: SIGN_H },
      })
    }
    y += rowH(row) + GAP
  }
  return { width, top, spots, pairs }
}

type Front = { spots: [string, Spot][]; left: number; right: number; top: number }

/**
 * El frente: yo en el centro exacto y quien está libre a un lado y a otro.
 * Con `two`, la mitad pasa a una segunda fila detrás. `spread` es cuánto se abren.
 */
function placeFront(p: FieldInput, s: number, left: Side, right: Side, two: boolean, spread: number): Front | null {
  const mid = p.width / 2
  const others = p.free
  const me = p.me ? frontCell(Math.min(ME_MAX, s * ME_SCALE), s < S_MIN ? 44 : 130) : null
  const meW = me?.w ?? 0
  const n = others.length + (me ? 1 : 0)
  if (n === 0) return { spots: [], left: mid, right: mid, top: p.height }
  if (two && others.length === 0) return null

  const inFirst = two ? Math.ceil(n / 2) - (me ? 1 : 0) : others.length
  const behind = others.slice(inFirst)
  const taken = (side: Side) => (side.width ? side.width + GAP * 2 : 0)
  const room = [left, right].map((side) => mid - PAD - meW / 2 - taken(side))
  if (room.some((r) => r < -0.01)) return null
  const middle = 2 * (mid - PAD - Math.max(taken(left), taken(right)))

  // En pantallas estrechas las celdas ceden antes que la altura de los personajes.
  const floor = Math.max(FIGURE_HALF * 2 * s, s < S_MIN ? 44 : 60)
  let c: Cell | null = null
  for (let w = Math.max(frontCell(s, 130).w, floor); ; w = Math.max(floor, w - 4)) {
    const caps = room.map((r) => Math.floor((r + 0.01) / (w + GAP)))
    if (caps[0] + caps[1] >= inFirst && behind.length * (w + GAP) - GAP <= middle + 0.01) {
      c = frontCell(s, w)
      break
    }
    if (w <= floor) return null
  }

  // A un lado y otro de mí, alternando mientras haya sitio.
  const lanes: string[][] = [[], []]
  others.slice(0, inFirst).forEach((id, i) => {
    const want = i % 2
    const fits = (side: number) => (lanes[side].length + 1) * (c!.w + GAP) <= room[side] + 0.01
    lanes[fits(want) ? want : 1 - want].push(id)
  })
  const gap = Math.max(
    GAP,
    Math.min(spread, ...lanes.map((lane, side) => (lane.length ? (room[side] - lane.length * c!.w) / lane.length : spread))),
  )

  const spots: [string, Spot][] = []
  // Todos los pies de la fila a la misma altura.
  const ph = Math.max(me?.ph ?? 0, inFirst ? c.ph : 0)
  const bottom = p.height - BOTTOM
  let xl = mid - meW / 2
  let xr = mid + meW / 2
  if (me) spots.push([p.me!, spotOf(me, mid, bottom - ph - FEET * me.s, 'me')])
  else if (lanes[0].length && lanes[1].length) [xl, xr] = [mid + gap / 2, mid - gap / 2]
  lanes.forEach((lane, side) => {
    for (const id of lane) {
      const cx = side === 0 ? xl - gap - c!.w / 2 : xr + gap + c!.w / 2
      spots.push([id, spotOf(c!, cx, bottom - ph - FEET * c!.s, 'front')])
      if (side === 0) xl = cx - c!.w / 2
      else xr = cx + c!.w / 2
    }
  })
  let top = bottom - ph - FEET * Math.max(me?.s ?? 0, inFirst ? c.s : 0)

  if (behind.length) {
    const k = behind.length
    const slot = k > 1 ? Math.min(c.w + Math.max(GAP, spread), (middle - c.w) / (k - 1)) : 0
    const y = top - 6 - cellH(c)
    behind.forEach((id, i) => {
      const cx = mid + (i - (k - 1) / 2) * slot
      spots.push([id, spotOf(c!, cx, y, 'front')])
      xl = Math.min(xl, cx - c!.w / 2)
      xr = Math.max(xr, cx + c!.w / 2)
    })
    top = y
  }
  return top < p.top - 0.01 ? null : { spots, left: xl, right: xr, top }
}

/** Dónde van los ausentes: entre los que juegan y el frente, sobre los que juegan o por encima de todos. */
type BackMode = 'between' | 'over-sides' | 'above'
const BACK_MODES: BackMode[] = ['between', 'over-sides', 'above']

function placeBack(p: FieldInput, sb: number, front: Front, left: Side, right: Side, mode: BackMode, rows: number): [string, Spot][] | null {
  const n = p.away.length
  if (n === 0) return []
  const c = backCell(sb, sb < S_MIN ? 44 : 60)
  const sidesTop = Math.min(left.top, right.top)
  const inner = (side: Side) => (mode === 'between' && side.width ? side.width + GAP : 0)
  const spans =
    mode === 'above'
      ? [[PAD, p.width - PAD]]
      : [
          [PAD + inner(left), front.left - GAP],
          [front.right + GAP, p.width - PAD - inner(right)],
        ]
  const caps = spans.map(([a, b]) => Math.max(0, Math.floor((b - a + GAP) / (c.w + GAP))))
  const perRow = caps.reduce((a, b) => a + b, 0)
  if (perRow * rows < n) return null
  const used = Math.ceil(n / perRow)
  const height = used * cellH(c) + (used - 1) * 6
  const limit =
    mode === 'between' ? p.height - BOTTOM : mode === 'over-sides' ? Math.min(p.height - BOTTOM, sidesTop - 6) : Math.min(front.top, sidesTop) - 6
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

type Try = {
  /** Ausentes no menores que la mitad del frente (hasta 100 px). */
  strict: boolean
  /** Si con la regla de 190 px no sale, vale la otra cantidad de filas. */
  anyRows: boolean
}

function attempt(p: FieldInput, s: number, t: Try): FieldLayout | null {
  // La primera pareja a la derecha, la segunda a la izquierda, y así.
  const right = placeSide(p, s, p.playing.filter((_, i) => i % 2 === 0), 'right')
  const left = right && placeSide(p, s, p.playing.filter((_, i) => i % 2 === 1), 'left')
  if (!right || !left) return null

  const n = p.free.length + (p.me ? 1 : 0)
  const oneRow = p.free.length === 0 || n * ROW_SLOT <= p.width - left.width - right.width
  const sbMax = Math.max(Math.min(S_MIN, s), Math.min(170, s * 0.68))
  const sbMin = t.strict ? Math.min(sbMax, Math.max(S_MIN, Math.min(100, s * 0.5))) : Math.min(S_MIN, sbMax)

  for (const two of t.anyRows ? [!oneRow, oneRow] : [!oneRow]) {
    const spreads = two ? [SLOT_MAX - frontCell(s, 130).w, Math.max(GAP, s * 0.22), GAP] : [Math.max(GAP, s * 0.22), GAP]
    for (const spread of spreads) {
      const front = placeFront(p, s, left, right, two, Math.max(GAP, spread))
      if (!front) continue
      for (let sb = sbMax; ; sb = Math.max(sbMin, sb - 6)) {
        for (const rows of [1, 2, 3]) {
          for (const mode of BACK_MODES) {
            const back = placeBack(p, sb, front, left, right, mode, rows)
            if (!back) continue
            const spots = new Map([...front.spots, ...back, ...right.spots, ...left.spots])
            // La hierba empieza por encima de los pies de quien esté más atrás.
            const feet = Math.min(p.height * 0.54, ...[...spots.values()].map((q) => q.plateY - q.s * 0.32))
            return { spots, pairs: [...right.pairs, ...left.pairs], horizon: Math.max(p.height * 0.32, feet) }
          }
        }
        if (sb <= sbMin) break
      }
    }
  }
  return null
}

/** Sin sitio de ninguna forma (no debería pasar): una cuadrícula, cada cual en su hueco. */
function grid(p: FieldInput): FieldLayout {
  const ids = [...(p.me ? [p.me] : []), ...p.free, ...p.playing.flat(), ...p.away]
  const width = p.width - 2 * PAD
  const height = Math.max(1, p.height - p.top - BOTTOM)
  const cols = Math.max(1, Math.ceil(Math.sqrt((ids.length * width) / height)))
  const rows = Math.ceil(ids.length / cols)
  const [cw, ch] = [width / cols, height / rows]
  const s = Math.max(1, Math.min(cw / (FIGURE_HALF * 2), ch * 0.7))
  const c: Cell = { w: cw, s, plateW: cw, ph: ch * 0.3 }
  const spots = new Map(ids.map((id, i) => [id, spotOf(c, PAD + cw * ((i % cols) + 0.5), p.top + ch * Math.floor(i / cols), 'front')]))
  return { spots, pairs: [], horizon: p.height / 2 }
}

export function fieldLayout(p: FieldInput): FieldLayout {
  // De más exigente a menos; en cada vuelta gana el personaje más grande.
  const passes: (Try & { from: number; to: number })[] = [
    { strict: true, anyRows: false, from: S_MAX, to: S_MIN },
    { strict: false, anyRows: false, from: S_MAX, to: S_MIN },
    { strict: false, anyRows: true, from: S_MAX, to: S_MIN },
    { strict: false, anyRows: true, from: S_MIN, to: S_TINY },
  ]
  for (const pass of passes) {
    for (let s = pass.from; s >= pass.to; s -= s > S_MIN ? 3 : 2) {
      const out = attempt(p, s, pass)
      if (out) return out
    }
  }
  return grid(p)
}
