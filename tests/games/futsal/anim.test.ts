import { describe, expect, it } from 'vitest'
import { createStrideAnimator, KICK_MS, POSES, RUN_MIN_SPEED, STRIDE_STEP } from '../../../src/games/futsal/anim'

/** Mueve al muñeco a `speed` u/s en x durante `ms`, a 60 fps; devuelve los fotogramas vistos. */
function run(anim: ReturnType<typeof createStrideAnimator>, speed: number, ms: number, start = { x: 100, y: 100, t: 0 }) {
  const frames: string[] = []
  let last = anim.update({ x: start.x, y: start.y }, start.t)
  for (let t = start.t + 16; t <= start.t + ms; t += 16) {
    last = anim.update({ x: start.x + (speed * (t - start.t)) / 1000, y: start.y }, t)
    frames.push(last.frame)
  }
  return { frames, last }
}

describe('createStrideAnimator', () => {
  it('quieto: de pie, sin bote ni inclinación', () => {
    const a = createStrideAnimator()
    const { frames, last } = run(a, 0, 500)
    expect(new Set(frames)).toEqual(new Set(['stand']))
    expect(last.bob).toBe(0)
    expect(last.tilt).toBe(0)
  })

  it('corriendo alterna zancada izquierda, vuelo y zancada derecha', () => {
    const a = createStrideAnimator()
    const { frames } = run(a, 250, 1000)
    const tail = frames.slice(10)
    expect(tail).toContain('runA')
    expect(tail).toContain('runB')
    expect(tail).toContain('pass')
    expect(tail).not.toContain('stand')
  })

  it('cuanto más rápido, más cambios de fotograma (las piernas siguen al suelo recorrido)', () => {
    const changes = (fr: string[]) => fr.filter((f, i) => i > 0 && f !== fr[i - 1]).length
    const slow = run(createStrideAnimator(), 120, 1000).frames
    const fast = run(createStrideAnimator(), 360, 1000).frames
    expect(changes(fast)).toBeGreaterThan(changes(slow) * 2)
    // Unos 360 u/s entre STRIDE_STEP u por fotograma.
    expect(changes(fast)).toBeGreaterThan((360 / STRIDE_STEP) * 0.6)
  })

  it('por debajo de la velocidad mínima no anima la carrera', () => {
    const { frames } = run(createStrideAnimator(), RUN_MIN_SPEED * 0.5, 800)
    expect(frames.slice(10).every((f) => f === 'stand')).toBe(true)
  })

  it('se inclina hacia donde corre y bota en el vuelo', () => {
    const right = run(createStrideAnimator(), 300, 600)
    expect(right.frames.length).toBeGreaterThan(0)
    const a = createStrideAnimator()
    const left = run(a, -300, 600)
    expect(right.last.tilt).toBeGreaterThan(0.05)
    expect(left.last.tilt).toBeLessThan(-0.05)
    // En algún fotograma de vuelo el cuerpo sube.
    const b = createStrideAnimator()
    let sawBob = false
    b.update({ x: 0, y: 0 }, 0)
    for (let t = 16; t < 800; t += 16) if (b.update({ x: (300 * t) / 1000, y: 0 }, t).bob < 0) sawBob = true
    expect(sawBob).toBe(true)
  })

  it('un salto grande (saque) no cuenta como carrera', () => {
    const a = createStrideAnimator()
    a.update({ x: 0, y: 0 }, 0)
    expect(a.update({ x: 400, y: 0 }, 16).frame).toBe('stand')
    expect(a.update({ x: 400, y: 0 }, 32).frame).toBe('stand')
  })

  it('al soltar el chute hace el gesto de patada durante KICK_MS', () => {
    const a = createStrideAnimator()
    a.update({ x: 0, y: 0 }, 0)
    expect(a.update({ x: 0, y: 0 }, 16, true).frame).toBe('kick')
    expect(a.update({ x: 0, y: 0 }, 16 + KICK_MS - 1).frame).toBe('kick')
    expect(a.update({ x: 0, y: 0 }, 16 + KICK_MS + 1).frame).toBe('stand')
  })

  it('las posturas de zancada levantan pies opuestos y la patada levanta más', () => {
    expect(POSES.runA.lift![0]).toBeGreaterThan(0)
    expect(POSES.runA.lift![1]).toBe(0)
    expect(POSES.runB.lift![1]).toBeGreaterThan(0)
    expect(POSES.runB.lift![0]).toBe(0)
    expect(POSES.kick.lift![1]).toBeGreaterThan(POSES.runB.lift![1])
  })
})
