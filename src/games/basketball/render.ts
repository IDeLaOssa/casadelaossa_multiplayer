/**
 * Capa de dibujo del baloncesto con Phaser. Solo pinta el `BcView` que le pasa el controlador:
 * no simula ni lee la entrada. Se carga de forma diferida (index.ts) y recibe el espacio de
 * nombres de Phaser ya importado.
 *
 * El mundo ES la pantalla (sin giro por lado): x crece hacia la canasta (derecha) y y hacia
 * abajo. Los jugadores son avatares de pie (texturas pintadas una vez con drawAvatar) con los
 * pies en su posición, un anillo de su color en el suelo y el orden de dibujo por y. El balón
 * tiene altura: se dibuja con escala 1 + z/300, elevado, con su sombra en el suelo.
 */
import type * as PhaserNS from 'phaser'
import type { Avatar } from '../../core/types'
import { createStrideAnimator, FRAMES, POSES, type Frame, type StrideAnimator } from '../court/anim'
import { avatarCanvas, defaultAvatar, type Team } from '../court/avatars'
import {
  BALL_R,
  BOARD_X,
  BOARD_Y0,
  BOARD_Y1,
  CHECK,
  CORNER_Y0,
  CORNER_Y1,
  COURT_H,
  COURT_W,
  DRIBBLE_CD_MS,
  PAINT,
  PLAYER_R,
  RIM,
  RIM_R,
  THREE_R,
} from './config'
import type { BcView } from './controller'
import { GREEN_CENTER, greenHalfWidth, isContested, meterValue } from './shot'
import type { Player, Side, Vec, World } from './types'

type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image
export type { Team }
export { defaultAvatar }

export const COURT_COLORS = {
  surround: 0x3b2412,
  court: 0xc98a4b,
  plank: 0xd69a5a,
  paint: 0xb9602f,
  line: 0xffffff,
  board: 0xf1f5f9,
  rim: 0xea580c,
  net: 0xe5e7eb,
  mine: 0xfacc15,
  mineDark: 0xb45309,
  rival: 0xef4444,
  rivalDark: 0x991b1b,
  ball: 0xf97316,
  ballLine: 0x7c2d12,
  shadow: 0x000000,
  meterBack: 0x111827,
  meterGreen: 0x22c55e,
  needle: 0xffffff,
  cooldown: 0x38bdf8,
  star: 0xfde047,
}
const C = COURT_COLORS

/** Margen alrededor de la pista (u): arriba para la cabeza de quien pisa la banda, abajo para los pies. */
export const COURT_MARGIN = { x: 20, top: 48, bottom: 24 }
const MX = COURT_MARGIN.x
const MT = COURT_MARGIN.top

/** Alto visible del avatar (de los pies a la coronilla). */
export const AVATAR_H = Math.round(3.6 * PLAYER_R)
/** En la caja 100 × 100 de drawAvatar, los pies están en y ≈ 93 y la coronilla en y ≈ 8. */
const FEET = 0.93
const BOX = AVATAR_H / 0.85
const RING_RX = PLAYER_R + 2
const RING_RY = RING_RX * 0.5

/** Medidor vertical junto al tirador. */
const METER_W = 12
const METER_H = 90
/** Cuántas u de pantalla sube el balón por cada u de z. */
const LIFT = 0.5
const SHOOT_WARN = 'Saca de la línea de 3'

type Placed = Vec & { depth: number }
export type SceneLayout = { players: Record<Team, Placed>; ball: Placed & { z: number } }

const depthAt = (y: number) => 100 + y

/** Escala visual del balón según su altura. */
export const ballScale = (z: number) => 1 + z / 300

/**
 * Posiciones (sin margen) y profundidad de dibujo. El balón que alguien lleva va justo encima
 * de su cuerpo; el que vuela se dibuja delante de todos.
 */
export function sceneLayout(v: BcView, mySide: Side): SceneLayout {
  const w = v.world
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  const at = (p: Vec): Placed => ({ x: p.x, y: p.y, depth: depthAt(p.y) })
  const players = { mine: at(w.players[mySide]), rival: at(w.players[rival]) }
  const ball = { ...at(w.ball), z: w.ball.z }
  if (w.owner && w.ball.z <= 0.5) ball.depth = players[w.owner === mySide ? 'mine' : 'rival'].depth + 0.5
  if (w.ball.z > 0.5) ball.depth = 4000
  else if (w.owner && w.ball.z > 0) ball.depth = Math.max(ball.depth, players[w.owner === mySide ? 'mine' : 'rival'].depth + 0.5)
  return { players, ball }
}

export type CourtRenderer = { draw(v: BcView): void; destroy(): void }

/**
 * `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y la pista se puede dibujar.
 * `avatars`: los de mi jugador y el rival (null = el de por defecto de su equipo).
 */
export function createCourtRenderer(
  Phaser: PhaserLib,
  parent: HTMLElement,
  mySide: Side,
  onReady?: () => void,
  avatars: Record<Team, Avatar | null> = { mine: null, rival: null },
): CourtRenderer {
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  let courtG: G | null = null
  let ground: G | null = null
  let ballG: G | null = null
  let overlay: G | null = null
  let warn: PhaserNS.GameObjects.Text | null = null
  const bodies: Partial<Record<Team, Img>> = {}
  const anims: Record<Team, StrideAnimator> = { mine: createStrideAnimator(), rival: createStrideAnimator() }
  /** Si cada jugador estaba en «shooting» en el fotograma anterior (para el gesto al soltar). */
  const wasShooting: Record<Team, boolean> = { mine: false, rival: false }
  const trails: Record<Team, Vec[]> = { mine: [], rival: [] }
  let pending: BcView | null = null
  const texKey = (id: Team, frame: Frame) => `bc-avatar-${id}-${frame}`

  function placeBody(id: Team, at: Placed, now: number, kicked: boolean, stunned: boolean): void {
    const body = bodies[id]
    const a = anims[id].update(at, now, kicked)
    if (!body) return
    const frame: Frame = stunned ? 'stand' : a.frame
    const tilt = stunned ? Math.sin(now / 70) * 0.12 : a.tilt
    body
      .setTexture(texKey(id, frame))
      .setPosition(at.x + MX, at.y + MT + (stunned ? 0 : a.bob))
      .setRotation(tilt)
      .setDepth(at.depth)
  }

  function drawCourt(t: G) {
    const W = COURT_W
    const H = COURT_H
    t.fillStyle(C.surround).fillRect(-MX, -MT, W + 2 * MX, H + MT + COURT_MARGIN.bottom)
    // Parqué: tablas verticales alternas.
    t.fillStyle(C.court).fillRect(0, 0, W, H)
    t.fillStyle(C.plank)
    for (let x = 0; x < W; x += 40) t.fillRect(x, 0, 20, H)
    // Zona pintada y círculo de tiros libres.
    t.fillStyle(C.paint, 0.55).fillRect(PAINT.x0, PAINT.y0, PAINT.x1 - PAINT.x0, PAINT.y1 - PAINT.y0)
    t.lineStyle(4, C.line, 0.95)
    t.strokeRect(PAINT.x0, PAINT.y0, PAINT.x1 - PAINT.x0, PAINT.y1 - PAINT.y0)
    t.beginPath().arc(PAINT.x0, RIM.y, (PAINT.y1 - PAINT.y0) / 2, -Math.PI / 2, Math.PI / 2).strokePath()
    // Línea de 3: rectas de esquina y arco.
    const dx = Math.sqrt(THREE_R * THREE_R - (RIM.y - CORNER_Y0) ** 2)
    const a0 = Math.atan2(CORNER_Y0 - RIM.y, -dx)
    const a1 = Math.atan2(CORNER_Y1 - RIM.y, -dx)
    t.lineBetween(RIM.x - dx, CORNER_Y0, W, CORNER_Y0)
    t.lineBetween(RIM.x - dx, CORNER_Y1, W, CORNER_Y1)
    // El arco pasa por la izquierda (ángulo π): de a1 (abajo) a a0 + 2π (arriba).
    const pts: Vec[] = []
    const n = 48
    for (let i = 0; i <= n; i++) {
      const a = a1 + ((a0 + 2 * Math.PI - a1) * i) / n
      pts.push({ x: RIM.x + Math.cos(a) * THREE_R, y: RIM.y + Math.sin(a) * THREE_R })
    }
    t.strokePoints(pts, false)
    // Semicírculo del centro de la pista (a la izquierda) y punto de saque.
    t.beginPath().arc(0, H / 2, 110, -Math.PI / 2, Math.PI / 2).strokePath()
    t.strokeRect(0, 0, W, H)
    t.fillStyle(C.line, 0.8).fillCircle(CHECK.x, CHECK.y, 5)
    // Tablero y aro.
    t.lineStyle(6, C.board, 1).lineBetween(BOARD_X, BOARD_Y0, BOARD_X, BOARD_Y1)
    t.lineStyle(3, C.rim, 1).lineBetween(BOARD_X, RIM.y, RIM.x + RIM_R, RIM.y)
    t.lineStyle(5, C.rim, 1).strokeCircle(RIM.x, RIM.y, RIM_R)
    t.lineStyle(1, C.net, 0.6)
    for (const k of [-0.6, 0, 0.6]) t.lineBetween(RIM.x - RIM_R * 0.8, RIM.y + k * RIM_R, RIM.x + RIM_R * 0.8, RIM.y + k * RIM_R)
  }

  function drawFootRing(t: G, at: Vec, color: number, alpha = 1) {
    t.fillStyle(C.shadow, 0.3).fillEllipse(at.x + 2, at.y + 2, RING_RX * 2, RING_RY * 2)
    t.fillStyle(color, 0.25 * alpha).fillEllipse(at.x, at.y, RING_RX * 2, RING_RY * 2)
    t.lineStyle(4, color, alpha).strokeEllipse(at.x, at.y, RING_RX * 2, RING_RY * 2)
  }

  function ellipseArc(t: G, at: Vec, from: number, to: number) {
    const pts: Vec[] = []
    const n = Math.max(2, Math.ceil(((to - from) / (2 * Math.PI)) * 40))
    for (let i = 0; i <= n; i++) {
      const a = from + ((to - from) * i) / n
      pts.push({ x: at.x + Math.cos(a) * (RING_RX + 5), y: at.y + Math.sin(a) * (RING_RY + 4) })
    }
    t.strokePoints(pts, false)
  }

  function drawStar(t: G, x: number, y: number, r: number) {
    const pts: Vec[] = []
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      const rr = i % 2 === 0 ? r : r * 0.45
      pts.push({ x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr })
    }
    t.fillStyle(C.star).fillPoints(pts, true)
  }

  /** Medidor vertical junto al tirador: franja verde de SU tiro (según lo que se ve) y la aguja. */
  function drawMeter(o: G, w: World, side: Side, at: Vec) {
    const p = w.players[side]
    const dist = Math.hypot(RIM.x - p.x, RIM.y - p.y)
    const contested = isContested(w, side)
    const hw = greenHalfWidth(dist, contested)
    const x = at.x + PLAYER_R + 14
    const bottom = at.y
    const top = bottom - METER_H
    const y = (m: number) => bottom - m * METER_H
    o.fillStyle(C.meterBack, 0.85).fillRect(x - 2, top - 2, METER_W + 4, METER_H + 4)
    const g0 = Math.max(0, GREEN_CENTER - hw)
    const g1 = Math.min(1, GREEN_CENTER + hw)
    o.fillStyle(C.meterGreen).fillRect(x, y(g1), METER_W, y(g0) - y(g1))
    const m = y(meterValue(p.meterMs))
    o.fillStyle(C.needle).fillRect(x - 4, m - 2, METER_W + 8, 4)
  }

  function drawPlayer(team: Team, w: World, side: Side, at: Placed, now: number, hasBall: boolean) {
    const p = w.players[side]
    const fill = team === 'mine' ? C.mine : C.rival
    const t = ground!
    const trail = trails[team]
    if (p.state === 'dribble') {
      trail.push({ x: at.x, y: at.y })
      if (trail.length > 6) trail.shift()
    } else trail.length = 0
    trail.forEach((q, i) => t.fillStyle(fill, 0.1 + 0.07 * i).fillEllipse(q.x, q.y, RING_RX * (1.2 + 0.12 * i), RING_RY * (1.2 + 0.12 * i)))
    const stunned = p.state === 'stunned'
    const alpha = stunned && Math.floor(now / 90) % 2 === 0 ? 0.45 : 1
    drawFootRing(t, at, fill)
    // Gesto al soltar el tiro: deja de estar en «shooting» con el balón ya en el aire.
    const shooting = p.state === 'shooting'
    const released = wasShooting[team] && !shooting && !hasBall
    wasShooting[team] = shooting
    placeBody(team, at, now, released, stunned)
    bodies[team]?.setAlpha(alpha)
    const ov = overlay!
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const a = now / 180 + (i * 2 * Math.PI) / 3
        drawStar(ov, at.x + Math.cos(a) * (PLAYER_R + 2), at.y - AVATAR_H - 2 + Math.sin(a) * 6, 6)
      }
    }
    if (shooting) drawMeter(ov, w, side, at)
  }

  /** Anillo de recarga del crossover (solo el propio): se cierra cuando vuelve a estar listo. */
  function drawCooldown(p: Player, at: Vec) {
    if (p.dribbleCd <= 0) return
    const left = Math.min(1, p.dribbleCd / DRIBBLE_CD_MS)
    ground!.lineStyle(3, C.cooldown, 0.95)
    ellipseArc(ground!, at, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (1 - left))
  }

  function drawBall(b: Placed & { z: number }) {
    const t = ballG!
    const s = ballScale(b.z)
    const r = BALL_R * s
    t.clear().setDepth(b.depth)
    // Sombra en el suelo: más pequeña y tenue cuanto más alto.
    t.fillStyle(C.shadow, Math.max(0.12, 0.3 - b.z / 900)).fillEllipse(b.x + 2, b.y + 4, BALL_R * 2.2, BALL_R * 1.2)
    const by = b.y - b.z * LIFT
    t.fillStyle(C.ball).fillCircle(b.x, by, r)
    t.lineStyle(1.5, C.ballLine, 0.9).strokeCircle(b.x, by, r)
    t.lineBetween(b.x - r, by, b.x + r, by)
    t.lineBetween(b.x, by - r, b.x, by + r)
  }

  function paint(v: BcView) {
    if (!ground) return
    const now = performance.now()
    const w = v.world
    const l = sceneLayout(v, mySide)
    ground.clear()
    overlay!.clear()
    drawPlayer('rival', w, rival, l.players.rival, now, w.owner === rival)
    drawPlayer('mine', w, mySide, l.players.mine, now, w.owner === mySide)
    drawCooldown(w.players[mySide], l.players.mine)
    drawBall(l.ball)
    // «Saca de la línea de 3» sobre mi jugador.
    const show = w.mustClear === mySide
    warn?.setVisible(show)
    if (show) warn?.setPosition(l.players.mine.x + MX, l.players.mine.y + MT - AVATAR_H - 10)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: COURT_W + 2 * MX,
    height: COURT_H + MT + COURT_MARGIN.bottom,
    backgroundColor: '#3b2412',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: {
      create(this: PhaserNS.Scene) {
        const layer = (depth: number) => this.add.graphics().setPosition(MX, MT).setDepth(depth)
        courtG = layer(0)
        ground = layer(50)
        drawCourt(courtG)
        const textures: [Team, Avatar][] = [
          ['mine', avatars.mine ?? defaultAvatar('mine')],
          ['rival', avatars.rival ?? defaultAvatar('rival')],
        ]
        for (const [id, avatar] of textures) {
          for (const frame of FRAMES) this.textures.addCanvas(texKey(id, frame), avatarCanvas(avatar, { pose: POSES[frame] }))
          bodies[id] = this.add.image(-1000, -1000, texKey(id, 'stand')).setOrigin(0.5, FEET).setDisplaySize(BOX, BOX)
        }
        ballG = layer(0)
        overlay = layer(5000)
        warn = this.add
          .text(-1000, -1000, SHOOT_WARN, {
            fontFamily: 'Barlow, system-ui, sans-serif',
            fontStyle: 'bold',
            fontSize: '26px',
            color: '#fde047',
            backgroundColor: 'rgba(0,0,0,0.75)',
            padding: { x: 8, y: 3 },
          })
          .setOrigin(0.5, 1)
          .setDepth(6000)
          .setVisible(false)
        if (pending) paint(pending)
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
      courtG = ground = ballG = overlay = null
      warn = null
      pending = null
      game.destroy(true)
    },
  }
}
