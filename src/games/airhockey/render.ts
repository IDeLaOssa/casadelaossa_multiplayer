/**
 * Capa de dibujo del air hockey con Phaser. Solo pinta el `View` que le pasa
 * el controlador: no simula ni lee la entrada. Se carga de forma diferida
 * (index.ts) y recibe el espacio de nombres de Phaser ya importado.
 */
import type * as PhaserNS from 'phaser'
import { prefersReducedMotion } from '../../ui/motion'
import { createJuice } from '../court/juice'
import { FASTER_MS, FLASH_MS, GOAL_W, JUICE, MALLET_R, PUCK_R, TABLE_H, TABLE_W, rallyLevel } from './config'
import type { View } from './controller'
import { createTrail, tableEvents } from './feel'
import type { Side, Vec, World } from './physics'

type PhaserLib = typeof PhaserNS

export const TABLE_COLORS = {
  ice: 0xe3f4fb,
  iceLine: 0xb6dbea,
  rail: 0x17402a,
  railEdge: 0x2bb5c9,
  center: 0x3b82f6,
  goal: 0x05110a,
  puck: 0x111111,
  puckRing: 0x4b5563,
  mine: 0xfacc15,
  mineDark: 0xb45309,
  rival: 0xef4444,
  rivalDark: 0x991b1b,
  /** Estela del disco por nivel del peloteo. */
  trail: [0x475569, 0x0e7490, 0x6d28d9, 0xc2410c, 0xbe123c],
  spark: 0xf97316,
  flash: 0xfde047,
}
const C = TABLE_COLORS
const RAIL = 16
const GOAL_L = (TABLE_W - GOAL_W) / 2

export type TableRenderer = { draw(v: View): void; destroy(): void }

/** `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y la mesa se puede dibujar. */
export function createTableRenderer(Phaser: PhaserLib, parent: HTMLElement, mySide: Side, onReady?: () => void): TableRenderer {
  // El invitado ve la mesa girada 180°: su portería queda abajo.
  const flip = (p: Vec): Vec => (mySide === 'guest' ? { x: TABLE_W - p.x, y: TABLE_H - p.y } : p)
  /** La mesa y los destellos van debajo del rótulo; el disco y los mazos, encima. */
  let ground: PhaserNS.GameObjects.Graphics | null = null
  let g: PhaserNS.GameObjects.Graphics | null = null
  let banner: PhaserNS.GameObjects.Text | null = null
  let scene: PhaserNS.Scene | null = null
  let pending: View | null = null
  // ---- sensación (solo dibujo) ----
  const juice = createJuice(prefersReducedMotion)
  const trail = createTrail()
  let seen: World | null = null
  let fasterAt = -Infinity
  let flashes: { at: Vec; since: number }[] = []

  function drawTable(t: PhaserNS.GameObjects.Graphics) {
    t.fillStyle(C.ice).fillRect(0, 0, TABLE_W, TABLE_H)
    // Línea y círculo central, áreas de portería.
    t.lineStyle(6, C.center, 0.85).lineBetween(0, TABLE_H / 2, TABLE_W, TABLE_H / 2)
    t.strokeCircle(TABLE_W / 2, TABLE_H / 2, 70)
    t.fillStyle(C.center, 0.85).fillCircle(TABLE_W / 2, TABLE_H / 2, 8)
    t.lineStyle(4, C.iceLine, 1)
    t.beginPath().arc(TABLE_W / 2, 0, GOAL_W / 2 + 20, 0, Math.PI).strokePath()
    t.beginPath().arc(TABLE_W / 2, TABLE_H, GOAL_W / 2 + 20, Math.PI, 2 * Math.PI).strokePath()
    // Bandas con su borde y las bocas de las porterías.
    t.fillStyle(C.rail)
    t.fillRect(0, 0, TABLE_W, RAIL).fillRect(0, TABLE_H - RAIL, TABLE_W, RAIL)
    t.fillRect(0, 0, RAIL, TABLE_H).fillRect(TABLE_W - RAIL, 0, RAIL, TABLE_H)
    t.lineStyle(3, C.railEdge, 1).strokeRect(RAIL, RAIL, TABLE_W - 2 * RAIL, TABLE_H - 2 * RAIL)
    t.fillStyle(C.goal).fillRect(GOAL_L, 0, GOAL_W, RAIL + 2).fillRect(GOAL_L, TABLE_H - RAIL - 2, GOAL_W, RAIL + 2)
  }

  function drawMallet(t: PhaserNS.GameObjects.Graphics, p: Vec, fill: number, dark: number) {
    t.fillStyle(dark).fillCircle(p.x, p.y, MALLET_R)
    t.fillStyle(fill).fillCircle(p.x, p.y, MALLET_R - 6)
    t.fillStyle(dark).fillCircle(p.x, p.y, MALLET_R * 0.42)
    t.fillStyle(fill).fillCircle(p.x - 3, p.y - 3, MALLET_R * 0.3)
  }

  /** Lo nuevo desde el fotograma anterior. Tras una espera (recarga) no se celebra nada. */
  function feel(v: View, now: number) {
    for (const e of tableEvents(seen, v.world)) {
      if (e.kind === 'faster') fasterAt = now
      else if (e.kind === 'band') flashes.push({ at: flip(e.at), since: now })
      else if (e.kind === 'hit') juice.add({ ...JUICE.hit, burst: { ...flip(e.at), color: C.spark, count: JUICE.hit.particles } }, now)
      else juice.add(JUICE.goal, now)
    }
    seen = v.waiting ? null : v.world
  }

  /** Destello en la banda donde rebota: un trazo sobre ella que se apaga. */
  function drawFlashes(t: PhaserNS.GameObjects.Graphics, now: number) {
    flashes = flashes.filter((f) => now - f.since < FLASH_MS)
    for (const { at, since } of flashes) {
      const alpha = 1 - (now - since) / FLASH_MS
      const side = at.x === 0 || at.x === TABLE_W
      const long = 96
      const x = side ? Math.min(at.x, TABLE_W - RAIL) : at.x - long / 2
      const y = side ? at.y - long / 2 : Math.min(at.y, TABLE_H - RAIL)
      t.fillStyle(C.flash, alpha).fillRect(x, y, side ? RAIL : long, side ? long : RAIL)
    }
  }

  /** La sacudida es de pantalla: se pasa a unidades de la mesa según lo que mide el lienzo. */
  function shakeCamera(now: number) {
    const k = TABLE_W / (parent.querySelector('canvas')?.clientWidth || TABLE_W)
    const off = juice.offset(now)
    scene?.cameras.main.setScroll(off.x * k, off.y * k)
  }

  /** «¡Más rápido!» pintado en el hielo: el disco y los mazos pasan por encima. */
  function showBanner(now: number) {
    const age = now - fasterAt
    banner?.setVisible(age < FASTER_MS)
    if (age < FASTER_MS) banner?.setAlpha(Math.min(1, (FASTER_MS - age) / 250))
  }

  function paint(v: View) {
    if (!g || !ground) return
    const now = performance.now()
    ground.clear()
    drawTable(ground)
    drawFlashes(ground, now)
    showBanner(now)
    shakeCamera(now)
    g.clear()
    const rival: Side = mySide === 'host' ? 'guest' : 'host'
    const puck = flip(v.world.puck)
    const level = rallyLevel(v.world.rally)
    trail.push(puck, now)
    for (const d of trail.points(now, level)) g.fillStyle(C.trail[level], d.alpha).fillCircle(d.x, d.y, d.r)
    g.fillStyle(C.puckRing).fillCircle(puck.x, puck.y, PUCK_R)
    g.fillStyle(C.puck).fillCircle(puck.x, puck.y, PUCK_R - 4)
    drawMallet(g, flip(v.world.mallets[rival]), C.rival, C.rivalDark)
    drawMallet(g, flip(v.world.mallets[mySide]), C.mine, C.mineDark)
    for (const p of juice.particles(now)) g.fillStyle(p.color, p.alpha).fillCircle(p.x, p.y, p.r)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: TABLE_W,
    height: TABLE_H,
    // Color de la banda: es lo que asoma por el borde al sacudir la cámara.
    backgroundColor: '#17402a',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: {
      create(this: PhaserNS.Scene) {
        scene = this
        ground = this.add.graphics()
        banner = this.add
          .text(TABLE_W / 2, TABLE_H / 2, '¡Más rápido!', {
            fontFamily: "'Casa Rótulo', system-ui, sans-serif",
            fontSize: '40px',
            color: '#3b2500',
            backgroundColor: '#ffd23f',
            padding: { x: 14, y: 6 },
          })
          .setOrigin(0.5)
          .setVisible(false)
        g = this.add.graphics()
        if (pending) paint(pending)
        else drawTable(ground)
        onReady?.()
      },
    },
  })

  return {
    draw(v) {
      pending = v
      if (g) feel(v, performance.now())
      paint(v)
    },
    destroy() {
      g = null
      ground = null
      banner = null
      scene = null
      pending = null
      game.destroy(true)
    },
  }
}
