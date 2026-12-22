import { describe, expect, it } from 'vitest'
import { newCar, stepCar } from '../../../src/games/racing/car'
import { MAX_SPEED, OFF_MAX_SPEED } from '../../../src/games/racing/config'
import { type Track, type Vec, gridSlot, pointAt, project, surfaceAt } from '../../../src/games/racing/track'
import { CIRCUIT_IDS, TRACKS, resolveCircuit, trackById } from '../../../src/games/racing/tracks'

function segHit(a: Vec, b: Vec, c: Vec, d: Vec): boolean {
  const o = (p: Vec, q: Vec, r: Vec) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = o(a, b, c)
  const d2 = o(a, b, d)
  const d3 = o(c, d, a)
  const d4 = o(c, d, b)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/** Distancia desde `p` por la dirección `dir` hasta el primer muro, o Infinity. */
function rayWall(t: Track, p: Vec, dir: Vec): number {
  let best = Infinity
  for (const [a, b] of t.walls) {
    const ex = b.x - a.x
    const ey = b.y - a.y
    const den = dir.x * ey - dir.y * ex
    if (Math.abs(den) < 1e-12) continue
    const k = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den
    const u = ((a.x - p.x) * dir.y - (a.y - p.y) * dir.x) / den
    if (k >= 0 && u >= 0 && u <= 1) best = Math.min(best, k)
  }
  return best
}

for (const id of CIRCUIT_IDS) {
  const t = TRACKS[id]
  describe(`circuito ${id}`, () => {
    it('la línea central es cerrada y sin autointersecciones', () => {
      expect(t.length).toBeGreaterThan(3000)
      // El GP Fernando Alonso es el circuito largo.
      expect(t.length).toBeLessThan(id === 'alonso' ? 16000 : 9000)
      const n = t.pts.length
      // Un solo expect al final: en el circuito largo son más de un millón de pares.
      const hits: [number, number][] = []
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue
          if (segHit(t.pts[i]!, t.pts[(i + 1) % n]!, t.pts[j]!, t.pts[(j + 1) % n]!)) hits.push([i, j])
        }
      }
      expect(hits).toEqual([])
      // Cabe en unos pocos miles de unidades.
      expect(t.bounds.x1 - t.bounds.x0).toBeLessThan(5000)
      expect(t.bounds.y1 - t.bounds.y0).toBeLessThan(5000)
    })

    it('los muros no tienen huecos', () => {
      for (let k = 0; k < 200; k++) {
        const p = pointAt(t, (t.length * k) / 200)
        const nx = -Math.sin(p.angle)
        const ny = Math.cos(p.angle)
        for (const sg of [1, -1]) {
          const r = rayWall(t, p, { x: nx * sg, y: ny * sg })
          expect(r).toBeGreaterThanOrEqual(t.width / 2)
          expect(r).toBeLessThanOrEqual(t.width / 2 + t.runoff + 1)
        }
      }
    })

    it('la parrilla está en pista y detrás de la meta', () => {
      for (const slot of [0, 1, 2, 3] as const) {
        const g = gridSlot(t, slot)
        expect(surfaceAt(t, g)).not.toBe('grass')
        const { s } = project(t, g)
        expect(s).toBeGreaterThan(t.length - 200)
        expect(s).toBeLessThan(t.length)
      }
      // slot 0 a la izquierda del slot 1 (mirando al avance)
      const a = gridSlot(t, 0)
      const b = gridSlot(t, 1)
      const cross = Math.cos(a.angle) * (b.y - a.y) - Math.sin(a.angle) * (b.x - a.x)
      expect(cross).toBeGreaterThan(0)
    })

    it('atajar no compensa', () => {
      const n = 400
      let checked = 0
      for (let k = 0; k < n; k++) {
        const sa = (t.length * k) / n
        // b entre 20 u y media vuelta por delante de a.
        const arc = 20 + ((t.length / 2 - 20) * ((k * 37) % n)) / n
        const a = pointAt(t, sa)
        const b = pointAt(t, sa + arc)
        const blocked = t.walls.some(([w0, w1]) => segHit(a, b, w0, w1))
        if (blocked) continue
        checked++
        const d = Math.hypot(b.x - a.x, b.y - a.y)
        expect(d / OFF_MAX_SPEED).toBeGreaterThanOrEqual(arc / MAX_SPEED)
      }
      expect(checked).toBeGreaterThan(0)
    })

    it('project da d≈0 en la línea central y |d|≈width/2 en el borde', () => {
      let hint: number | undefined
      // Pasos de menos de 90 u: project() con pista previa solo busca cerca.
      for (let k = 0; k < 200; k++) {
        const sIn = (t.length * k) / 200 + 3
        const p = pointAt(t, sIn)
        const r = project(t, p, hint)
        hint = r.i
        expect(Math.abs(r.d)).toBeLessThan(0.5)
        expect(Math.abs(r.s - sIn)).toBeLessThan(1)
        const e = { x: p.x - Math.sin(p.angle) * (t.width / 2), y: p.y + Math.cos(p.angle) * (t.width / 2) }
        const re = project(t, e)
        expect(Math.abs(Math.abs(re.d) - t.width / 2)).toBeLessThan(1.5)
      }
    })

    it('surfaceAt: la pista tiene su suelo y fuera es hierba', () => {
      const p = pointAt(t, 100)
      const out = { x: p.x - Math.sin(p.angle) * (t.width / 2 + 10), y: p.y + Math.cos(p.angle) * (t.width / 2 + 10) }
      expect(surfaceAt(t, out)).toBe('grass')
      const patches = t.patches ?? []
      if (patches.length === 0) expect(surfaceAt(t, p)).toBe(t.base)
    })
  })
}

describe('rovaniemi: hielo', () => {
  it('tiene placas de hielo en algunas curvas', () => {
    const t = trackById('rovaniemi')
    const ice = (t.patches ?? []).filter((p) => p.surface === 'ice')
    expect(ice.length).toBeGreaterThanOrEqual(2)
    for (const p of ice) {
      const mid = pointAt(t, ((p.from + p.to) / 2) * t.length)
      expect(surfaceAt(t, mid)).toBe('ice')
    }
    expect(surfaceAt(t, pointAt(t, 100))).toBe('snow')
  })
})

describe('GP Fernando Alonso', () => {
  it('datos: nombre, coche, tema, anchura y escape', () => {
    const t = trackById('alonso')
    expect(t.name).toBe('GP Fernando Alonso')
    expect(t.tagline).toBe('Asfalto · largo y técnico')
    expect(t.base).toBe('asphalt')
    expect(t.car).toBe('f1')
    expect(t.theme).toBe('gp')
    expect(t.width).toBeGreaterThanOrEqual(160)
    expect(t.width).toBeLessThanOrEqual(180)
    expect(t.runoff).toBeLessThanOrEqual(50)
    expect(CIRCUIT_IDS.at(-1)).toBe('alonso')
    expect(resolveCircuit('alonso', 'm1')).toBe('alonso')
  })

  it('es al menos 1,8 veces Mónaco y el más largo', () => {
    const t = trackById('alonso')
    expect(t.length).toBeGreaterThanOrEqual(1.8 * TRACKS.monaco.length)
    for (const id of CIRCUIT_IDS) if (id !== 'alonso') expect(t.length).toBeGreaterThan(TRACKS[id].length)
  })

  it('los muros y el escape no invaden otra parte del circuito', () => {
    const t = trackById('alonso')
    let min = Infinity
    for (let i = 0; i < t.pts.length; i++) {
      for (let j = i + 1; j < t.pts.length; j++) {
        const arc = t.cum[j]! - t.cum[i]!
        // Más de media vuelta de horquilla de recorrido entre los dos puntos: son tramos distintos.
        if (Math.min(arc, t.length - arc) < 520) continue
        min = Math.min(min, Math.hypot(t.pts[i]!.x - t.pts[j]!.x, t.pts[i]!.y - t.pts[j]!.y))
      }
    }
    expect(min).toBeGreaterThanOrEqual(t.width + 2 * t.runoff)
  })

  it('un piloto automático completa la vuelta sin pisar la hierba', () => {
    const t = trackById('alonso')
    const turn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
    let car = newCar(t, 0)
    let hint = project(t, car).i
    let travelled = 0
    let s = project(t, car).s
    for (let k = 0; k < 60 * 120 && travelled < t.length; k++) {
      const v = Math.hypot(car.vx, car.vy)
      const aim = pointAt(t, s + 60 + v * 0.15)
      const steer = Math.max(-1, Math.min(1, turn(Math.atan2(aim.y - car.y, aim.x - car.x) - car.angle) * 4))
      // Frena si en la distancia de frenado hay una curva cerrada.
      let bend = 0
      for (let d = 0; d <= (v * v) / 1400 + 60; d += 40) bend = Math.max(bend, Math.abs(turn(pointAt(t, s + d + 80).angle - pointAt(t, s + d).angle)))
      const limit = bend > 0.45 ? 230 : bend > 0.2 ? 320 : 600
      car = stepCar(car, { throttle: v > limit ? -1 : 1, steer, handbrake: false }, t, 1 / 60, hint)
      expect(surfaceAt(t, car)).toBe('asphalt')
      const r = project(t, car, hint)
      let ds = r.s - s
      if (ds < -t.length / 2) ds += t.length
      travelled += ds
      s = r.s
      hint = r.i
    }
    expect(travelled).toBeGreaterThanOrEqual(t.length)
  })
})

describe('anchuras y otros datos', () => {
  it('Mónaco es más estrecho que Indianápolis', () => {
    expect(TRACKS.monaco.width).toBeLessThan(TRACKS.indianapolis.width)
    expect(TRACKS.monaco.width).toBeCloseTo(140, -1)
  })
  it('Indianápolis tiene muro interior', () => {
    expect(TRACKS.indianapolis.obstacles?.length).toBeGreaterThan(0)
  })
})

describe('resolveCircuit', () => {
  it('es estable para el mismo matchId y cubre los 5 circuitos', () => {
    expect(resolveCircuit('random', 'm1')).toBe(resolveCircuit('random', 'm1'))
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) seen.add(resolveCircuit('random', `partida-${i}`))
    expect(seen.size).toBe(5)
    expect(seen).toContain('alonso')
  })
  it('respeta un circuito concreto y resuelve lo desconocido', () => {
    expect(resolveCircuit('monaco', 'x')).toBe('monaco')
    expect(CIRCUIT_IDS).toContain(resolveCircuit('xx', 'x'))
    expect(CIRCUIT_IDS).toContain(resolveCircuit(undefined, 'x'))
  })
})
