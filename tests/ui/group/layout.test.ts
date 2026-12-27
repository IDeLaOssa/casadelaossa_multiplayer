import { describe, expect, it } from 'vitest'
import { fieldLayout, FIGURE_HALF, type Box, type FieldInput, type FieldLayout } from '../../../src/ui/group/layout'

// Tamaños del campo (ancho de la ventana, alto del campo según su altura).
const clampH = (vh: number) => Math.min(720, Math.max(380, Math.round(Math.max(vh * 0.48, vh - 610))))
const SIZES = [
  [901, 700],
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1919, 1002],
  [2560, 1300],
].map(([w, vh]) => ({ width: w, height: clampH(vh), top: 64 }))

/** Cajas que no se pueden tapar: la cara y la placa de cada persona, y el cartel «Jugando». */
function boxes(l: FieldLayout): Box[] {
  const out: Box[] = []
  for (const p of l.spots.values()) {
    out.push({ x: p.cx - p.s * 0.3, y: p.y, w: p.s * 0.6, h: p.s * 0.5 })
    out.push({ x: p.cx - p.plateW / 2, y: p.plateY, w: p.plateW, h: p.plateH })
  }
  for (const pair of l.pairs) out.push(pair.sign, pair.icon)
  return out
}
/** Caja de la figura entera: tampoco se pisan entre sí (quien va delante no tapa a nadie). */
const figures = (l: FieldLayout): Box[] =>
  [...l.spots.values()].map((p) => ({ x: p.cx - p.s * FIGURE_HALF, y: p.y, w: p.s * FIGURE_HALF * 2, h: p.plateY + p.plateH - p.y }))

const overlap = (a: Box, b: Box) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01

function problems(input: FieldInput, l: FieldLayout): string[] {
  const out: string[] = []
  for (const list of [boxes(l), figures(l)]) {
    list.forEach((a, i) => {
      if (a.x < -0.01 || a.y < input.top - 0.01 || a.x + a.w > input.width + 0.01 || a.y + a.h > input.height + 0.01)
        out.push(`fuera ${JSON.stringify(a)}`)
      for (const b of list.slice(i + 1)) if (overlap(a, b)) out.push(`solape ${JSON.stringify(a)} ${JSON.stringify(b)}`)
    })
  }
  return out
}

let seed = 7
const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n

/** Reparto de `n` personas (contándome) en libres, ausentes y jugando (parejas y sueltos). */
function cast(n: number, free: number, pairs: number, solos: number): Pick<FieldInput, 'me' | 'free' | 'away' | 'playing'> {
  const ids = Array.from({ length: n - 1 }, (_, i) => `p${i}`)
  const take = (k: number) => ids.splice(0, k)
  const f = take(free)
  const playing: string[][] = []
  for (let i = 0; i < pairs; i++) playing.push(take(2))
  for (let i = 0; i < solos; i++) playing.push(take(1))
  return { me: 'me', free: f, away: ids, playing }
}

function casts(): ReturnType<typeof cast>[] {
  const out: ReturnType<typeof cast>[] = []
  for (let n = 1; n <= 16; n++) {
    const others = n - 1
    out.push(cast(n, others, 0, 0), cast(n, 0, 0, 0), cast(n, 0, Math.floor(others / 2), others % 2), cast(n, 0, 0, others))
    for (let i = 0; i < 12; i++) {
      const free = rnd(others + 1)
      const pairs = rnd(Math.floor((others - free) / 2) + 1)
      const solos = rnd(others - free - pairs * 2 + 1)
      out.push(cast(n, free, pairs, solos))
    }
  }
  return out
}

describe('reparto del campo', () => {
  it.each(SIZES)('nadie se solapa ni se sale a $width × $height (1–16 personas)', (size) => {
    for (const c of casts()) {
      const input = { ...size, ...c }
      const l = fieldLayout(input)
      const label = `free=${c.free.length} away=${c.away.length} playing=${c.playing.map((x) => x.length).join('')}`
      expect([...l.spots.keys()].sort(), label).toEqual(['me', ...c.free, ...c.away, ...c.playing.flat()].sort())
      expect(problems(input, l), label).toEqual([])
      // Se siguen viendo: nadie baja de 40 px.
      expect(Math.min(...[...l.spots.values()].map((p) => p.s)), label).toBeGreaterThanOrEqual(40)
      expect(Math.min(...[...l.spots.values()].map((p) => p.plateW)), label).toBeGreaterThanOrEqual(44)
    }
  })

  const desk = { width: 1919, height: 481, top: 64 }
  const spot = (l: FieldLayout, id: string) => l.spots.get(id)!

  it('yo en el centro, más grande que quien está libre, y los ausentes detrás y más pequeños', () => {
    const l = fieldLayout({ ...desk, ...cast(10, 2, 0, 0) })
    const me = spot(l, 'me')
    expect(Math.abs(me.cx - desk.width / 2)).toBeLessThan(2)
    expect(me.s).toBeGreaterThan(spot(l, 'p0').s)
    expect(spot(l, 'p0').s).toBeGreaterThan(spot(l, 'p5').s)
    expect(spot(l, 'p5').y).toBeLessThan(me.y)
    expect(spot(l, 'p0').cx).toBeLessThan(me.cx)
    expect(spot(l, 'p1').cx).toBeGreaterThan(me.cx)
    // En pantalla grande los personajes del frente no salen diminutos.
    expect(me.s).toBeGreaterThan(240)
  })

  it('con 6 o más al frente hay dos filas; con 5, una', () => {
    const rows = (free: number) => new Set([...fieldLayout({ ...desk, ...cast(free + 1, free, 0, 0) }).spots.values()].map((p) => Math.round(p.plateY))).size
    expect(rows(4)).toBe(1)
    expect(rows(5)).toBe(2)
  })

  it('quien juega va a un lateral, por parejas con el icono entre los dos', () => {
    const l = fieldLayout({ ...desk, ...cast(10, 2, 1, 0) })
    const [a, b] = [spot(l, 'p2'), spot(l, 'p3')]
    expect(a.cx).toBeGreaterThan(spot(l, 'p1').cx)
    expect(l.pairs).toHaveLength(1)
    expect(l.pairs[0].icon.x).toBeGreaterThan(a.cx)
    expect(l.pairs[0].icon.x + l.pairs[0].icon.w).toBeLessThan(b.cx)
  })
})
