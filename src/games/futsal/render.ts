/**
 * Capa de dibujo del fútbol sala con Phaser. Solo pinta el `FsView` que le pasa el
 * controlador: no simula ni lee la entrada. Se carga de forma diferida (index.ts) y
 * recibe el espacio de nombres de Phaser ya importado.
 */
import type * as PhaserNS from 'phaser'
import { BALL_R, DRIBBLE_CD_MS, FIELD_H, FIELD_W, GOAL_W, KEEPER_R, PLAYER_R, keeperY } from './config'
import type { FsView } from './controller'
import type { Player, Side, Vec } from './types'

type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics

export const PITCH_COLORS = {
  surround: 0x14532d,
  court: 0x1d6fa5,
  plank: 0x2179b3,
  area: 0x1a5f8f,
  line: 0xffffff,
  net: 0xe5e7eb,
  goalBack: 0x0b1220,
  mine: 0xfacc15,
  mineDark: 0xb45309,
  rival: 0xef4444,
  rivalDark: 0x991b1b,
  keeper: 0x22c55e,
  keeperDark: 0x14532d,
  ball: 0xffffff,
  ballMark: 0x111827,
  shadow: 0x000000,
  charge: 0xf97316,
  chargeBack: 0x111827,
  cooldown: 0x38bdf8,
  star: 0xfde047,
}
const C = PITCH_COLORS

/** Margen alrededor del campo (u): a los lados, y arriba y abajo para las porterías (por detrás de la línea de gol). */
export const PITCH_MARGIN = { x: 34, y: 28 }
const MX = PITCH_MARGIN.x
const MY = PITCH_MARGIN.y
const GOAL_DEPTH = 26
const GOAL_L = (FIELD_W - GOAL_W) / 2
const AREA_R = GOAL_W / 2 + 60
const CENTER_R = 80

export type PitchRenderer = { draw(v: FsView): void; destroy(): void }

/** `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y el campo se puede dibujar. */
export function createPitchRenderer(Phaser: PhaserLib, parent: HTMLElement, mySide: Side, onReady?: () => void): PitchRenderer {
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  const guest = mySide === 'guest'
  // El invitado ve el campo girado 180°: su portería queda abajo.
  const flip = (p: Vec): Vec => (guest ? { x: FIELD_W - p.x, y: FIELD_H - p.y } : p)
  const dir = (x: number, y: number): Vec => (guest ? { x: -x, y: -y } : { x, y })
  let g: G | null = null
  let pending: FsView | null = null
  /** Últimas posiciones de cada jugador mientras regatea (estela). */
  const trails: Record<Side, Vec[]> = { host: [], guest: [] }

  function drawPitch(t: G) {
    t.fillStyle(C.surround).fillRect(-MX, -MY, FIELD_W + 2 * MX, FIELD_H + 2 * MY)
    // Parqué: tablas horizontales alternas.
    t.fillStyle(C.court).fillRect(0, 0, FIELD_W, FIELD_H)
    t.fillStyle(C.plank)
    for (let y = 0; y < FIELD_H; y += 40) t.fillRect(0, y, FIELD_W, 20)
    // Áreas (semicírculo apoyado en la línea de gol) con su punto de penalti.
    t.fillStyle(C.area, 0.9)
    t.beginPath().arc(FIELD_W / 2, 0, AREA_R, 0, Math.PI).closePath().fillPath()
    t.beginPath().arc(FIELD_W / 2, FIELD_H, AREA_R, Math.PI, 2 * Math.PI).closePath().fillPath()
    t.lineStyle(4, C.line, 0.95)
    t.beginPath().arc(FIELD_W / 2, 0, AREA_R, 0, Math.PI).strokePath()
    t.beginPath().arc(FIELD_W / 2, FIELD_H, AREA_R, Math.PI, 2 * Math.PI).strokePath()
    t.fillStyle(C.line).fillCircle(FIELD_W / 2, 120, 4).fillCircle(FIELD_W / 2, FIELD_H - 120, 4)
    // Línea, círculo y punto central; bandas.
    t.lineBetween(0, FIELD_H / 2, FIELD_W, FIELD_H / 2)
    t.strokeCircle(FIELD_W / 2, FIELD_H / 2, CENTER_R)
    t.fillCircle(FIELD_W / 2, FIELD_H / 2, 5)
    t.strokeRect(0, 0, FIELD_W, FIELD_H)
    // Porterías, por detrás de la línea de gol, con red.
    for (const y0 of [-GOAL_DEPTH, FIELD_H]) {
      t.fillStyle(C.goalBack).fillRect(GOAL_L, y0, GOAL_W, GOAL_DEPTH)
      t.lineStyle(1, C.net, 0.45)
      for (let x = GOAL_L + 10; x < GOAL_L + GOAL_W; x += 10) t.lineBetween(x, y0, x, y0 + GOAL_DEPTH)
      for (let y = y0 + 8; y < y0 + GOAL_DEPTH; y += 8) t.lineBetween(GOAL_L, y, GOAL_L + GOAL_W, y)
      t.lineStyle(5, C.line, 1).strokeRect(GOAL_L, y0, GOAL_W, GOAL_DEPTH)
    }
  }

  function drawPlayer(t: G, side: Side, p: Player, fill: number, dark: number, now: number) {
    const at = flip(p)
    // Regate: estela de posiciones recientes.
    const trail = trails[side]
    if (p.state === 'dribble') {
      trail.push({ x: at.x, y: at.y })
      if (trail.length > 6) trail.shift()
    } else trail.length = 0
    trail.forEach((q, i) => t.fillStyle(fill, 0.08 + 0.06 * i).fillCircle(q.x, q.y, PLAYER_R * (0.6 + 0.06 * i)))
    // Descolocado: parpadea y le giran estrellas sobre la cabeza.
    const stunned = p.state === 'stunned'
    const alpha = stunned && Math.floor(now / 90) % 2 === 0 ? 0.45 : 1
    t.fillStyle(C.shadow, 0.25).fillCircle(at.x + 3, at.y + 4, PLAYER_R)
    t.fillStyle(dark, alpha).fillCircle(at.x, at.y, PLAYER_R)
    t.fillStyle(fill, alpha).fillCircle(at.x, at.y, PLAYER_R - 5)
    // Marca de dirección: punta hacia donde mira.
    const f = dir(p.fx, p.fy)
    const len = Math.hypot(f.x, f.y) || 1
    const ux = f.x / len
    const uy = f.y / len
    const tip = { x: at.x + ux * (PLAYER_R + 7), y: at.y + uy * (PLAYER_R + 7) }
    const bl = { x: at.x + ux * (PLAYER_R - 4) - uy * 8, y: at.y + uy * (PLAYER_R - 4) + ux * 8 }
    const br = { x: at.x + ux * (PLAYER_R - 4) + uy * 8, y: at.y + uy * (PLAYER_R - 4) - ux * 8 }
    t.fillStyle(dark, alpha).fillTriangle(tip.x, tip.y, bl.x, bl.y, br.x, br.y)
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const a = now / 180 + (i * 2 * Math.PI) / 3
        drawStar(t, at.x + Math.cos(a) * (PLAYER_R + 4), at.y - PLAYER_R * 0.4 + Math.sin(a) * 8, 6)
      }
    }
    // Carga del chute: barra junto al jugador.
    if (p.charging) {
      const w = 46
      const x = at.x - w / 2
      const y = at.y + PLAYER_R + 10
      t.fillStyle(C.chargeBack, 0.85).fillRect(x - 2, y - 2, w + 4, 10)
      t.fillStyle(C.charge).fillRect(x, y, w * Math.max(0, Math.min(1, p.charge)), 6)
    }
  }

  function drawStar(t: G, x: number, y: number, r: number) {
    const pts: PhaserNS.Types.Math.Vector2Like[] = []
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      const rr = i % 2 === 0 ? r : r * 0.45
      pts.push({ x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr })
    }
    t.fillStyle(C.star).fillPoints(pts, true)
  }

  /** Anillo de recarga del regate (solo el jugador propio): se cierra cuando vuelve a estar listo. */
  function drawCooldown(t: G, p: Player) {
    if (p.dribbleCd <= 0) return
    const at = flip(p)
    const left = Math.min(1, p.dribbleCd / DRIBBLE_CD_MS)
    t.lineStyle(3, C.cooldown, 0.9)
    t.beginPath().arc(at.x, at.y, PLAYER_R + 5, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (1 - left)).strokePath()
  }

  function drawKeeper(t: G, side: Side, x: number) {
    const at = flip({ x, y: keeperY(side) })
    const ring = side === mySide ? C.mine : C.rival
    t.fillStyle(C.shadow, 0.25).fillCircle(at.x + 3, at.y + 4, KEEPER_R)
    t.fillStyle(ring).fillCircle(at.x, at.y, KEEPER_R)
    t.fillStyle(C.keeperDark).fillCircle(at.x, at.y, KEEPER_R - 4)
    t.fillStyle(C.keeper).fillCircle(at.x, at.y, KEEPER_R - 7)
    // Guantes a los lados.
    t.fillStyle(C.ball).fillCircle(at.x - KEEPER_R, at.y, 5).fillCircle(at.x + KEEPER_R, at.y, 5)
  }

  function drawBall(t: G, v: FsView) {
    const b = flip(v.world.ball)
    t.fillStyle(C.shadow, 0.3).fillEllipse(b.x + 3, b.y + 5, BALL_R * 2.2, BALL_R * 1.5)
    t.fillStyle(C.ball).fillCircle(b.x, b.y, BALL_R)
    t.fillStyle(C.ballMark).fillCircle(b.x, b.y, BALL_R * 0.35)
    t.lineStyle(1.5, C.ballMark, 0.8).strokeCircle(b.x, b.y, BALL_R)
  }

  function paint(v: FsView) {
    if (!g) return
    const now = performance.now()
    g.clear()
    drawPitch(g)
    const w = v.world
    drawKeeper(g, rival, w.keepers[rival].x)
    drawKeeper(g, mySide, w.keepers[mySide].x)
    drawPlayer(g, rival, w.players[rival], C.rival, C.rivalDark, now)
    drawPlayer(g, mySide, w.players[mySide], C.mine, C.mineDark, now)
    drawCooldown(g, w.players[mySide])
    drawBall(g, v)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: FIELD_W + 2 * MX,
    height: FIELD_H + 2 * MY,
    backgroundColor: '#14532d',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: {
      create(this: PhaserNS.Scene) {
        g = this.add.graphics()
        // Mundo (0,0) en la esquina del campo, con el margen alrededor.
        g.setPosition(MX, MY)
        if (pending) paint(pending)
        else drawPitch(g)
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
