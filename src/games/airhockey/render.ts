/**
 * Capa de dibujo del air hockey con Phaser. Solo pinta el `View` que le pasa
 * el controlador: no simula ni lee la entrada. Se carga de forma diferida
 * (index.ts) y recibe el espacio de nombres de Phaser ya importado.
 */
import type * as PhaserNS from 'phaser'
import { GOAL_W, MALLET_R, PUCK_R, TABLE_H, TABLE_W } from './config'
import type { View } from './controller'
import type { Side, Vec } from './physics'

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
}
const C = TABLE_COLORS
const RAIL = 16
const GOAL_L = (TABLE_W - GOAL_W) / 2

export type TableRenderer = { draw(v: View): void; destroy(): void }

/** `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y la mesa se puede dibujar. */
export function createTableRenderer(Phaser: PhaserLib, parent: HTMLElement, mySide: Side, onReady?: () => void): TableRenderer {
  // El invitado ve la mesa girada 180°: su portería queda abajo.
  const flip = (p: Vec): Vec => (mySide === 'guest' ? { x: TABLE_W - p.x, y: TABLE_H - p.y } : p)
  let g: PhaserNS.GameObjects.Graphics | null = null
  let pending: View | null = null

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

  function paint(v: View) {
    if (!g) return
    g.clear()
    drawTable(g)
    const rival: Side = mySide === 'host' ? 'guest' : 'host'
    const puck = flip(v.world.puck)
    g.fillStyle(C.puckRing).fillCircle(puck.x, puck.y, PUCK_R)
    g.fillStyle(C.puck).fillCircle(puck.x, puck.y, PUCK_R - 4)
    drawMallet(g, flip(v.world.mallets[rival]), C.rival, C.rivalDark)
    drawMallet(g, flip(v.world.mallets[mySide]), C.mine, C.mineDark)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: TABLE_W,
    height: TABLE_H,
    backgroundColor: '#e3f4fb',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: {
      create(this: PhaserNS.Scene) {
        g = this.add.graphics()
        if (pending) paint(pending)
        else drawTable(g)
        onReady?.()
      },
    },
  })

  return {
    draw(v) {
      pending = v
      paint(v)
    },
    destroy() {
      g = null
      pending = null
      game.destroy(true)
    },
  }
}
