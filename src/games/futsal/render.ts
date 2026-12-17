/**
 * Capa de dibujo del fútbol sala con Phaser. Solo pinta el `FsView` que le pasa el
 * controlador: no simula ni lee la entrada. Se carga de forma diferida (index.ts) y
 * recibe el espacio de nombres de Phaser ya importado.
 *
 * El mundo es vertical, pero se ve HORIZONTAL (screen.ts): cada jugador ve su portería a la
 * izquierda. Los jugadores y los porteros son avatares de pie (texturas pintadas una vez con
 * drawAvatar) con los pies en su posición, un anillo de su color en el suelo y el orden de
 * dibujo por la y de pantalla (quien está más abajo tapa al de detrás).
 * Cada avatar tiene varias posturas (anim.ts): de pie, zancadas y patada, y al correr bota y
 * se inclina hacia donde va.
 */
import type * as PhaserNS from 'phaser'
import type { Avatar } from '../../core/types'
import { drawAvatar, type AvatarPose } from '../../shared/avatar/draw'
import { createStrideAnimator, FRAMES, POSES, type Frame, type StrideAnimator } from './anim'
import { BALL_R, DRIBBLE_CD_MS, GOAL_W, PLAYER_R, keeperY } from './config'
import type { FsView } from './controller'
import { SCREEN_H, SCREEN_W, worldDirToScreen, worldToScreen } from './screen'
import type { Player, Side, Vec } from './types'

type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image
export type Team = 'mine' | 'rival'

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

/**
 * Margen alrededor del campo (u de pantalla): a los lados para las porterías, arriba para la
 * cabeza de quien pisa la banda de arriba y abajo para la barra de carga.
 */
export const PITCH_MARGIN = { x: 34, top: 48, bottom: 24 }
const MX = PITCH_MARGIN.x
const MT = PITCH_MARGIN.top
const GOAL_DEPTH = 26
const GOAL_T = (SCREEN_H - GOAL_W) / 2
const AREA_R = GOAL_W / 2 + 60
const CENTER_R = 80

/** Alto visible del avatar (de los pies a la coronilla): ~2,6 × PLAYER_R. */
export const AVATAR_H = Math.round(3.6 * PLAYER_R)
/** En la caja 100 × 100 de drawAvatar, los pies están en y ≈ 93 y la coronilla en y ≈ 8. */
const FEET = 0.93
const BOX = AVATAR_H / 0.85
/** Lado del lienzo de cada textura (px): sobra para el campo escalado a pantalla completa. */
const TEX_PX = 160
/** Anillo del suelo (elipse por la perspectiva). */
const RING_RX = PLAYER_R + 2
const RING_RY = RING_RX * 0.5

const DEFAULTS: Record<Team, Avatar> = {
  mine: { skin: 1, hair: 1, hairColor: '#4b2e1e', shirt: '#f4c430', shorts: '#1d3557', number: 10, shoes: 0 },
  rival: { skin: 3, hair: 3, hairColor: '#1f1a17', shirt: '#e63946', shorts: '#f4f1e8', number: 7, shoes: 1 },
}
const KEEPERS: Record<Team, Avatar> = {
  mine: { skin: 2, hair: 0, hairColor: '#1f1a17', shirt: '#3fae5a', shorts: '#2a2d34', number: 1, shoes: 1 },
  rival: { skin: 0, hair: 2, hairColor: '#8c5a2b', shirt: '#7b4fd6', shorts: '#2a2d34', number: 1, shoes: 1 },
}

/** Avatar de un jugador sin avatar: fijo, con la camiseta del color de su equipo. */
export function defaultAvatar(team: Team): Avatar {
  return { ...DEFAULTS[team] }
}
/** Equipación fija de cada portero. */
export function keeperAvatar(team: Team): Avatar {
  return { ...KEEPERS[team] }
}

type Placed = Vec & { depth: number }
export type SceneLayout = {
  players: Record<Team, Placed>
  keepers: Record<Team, Placed>
  ball: Placed
}

const depthAt = (y: number) => 100 + y

/**
 * Posiciones en pantalla (sin margen) y profundidad de dibujo de todo lo que está de pie.
 * El balón que alguien lleva va justo encima de su cuerpo (no lo tapa su propio avatar).
 */
export function sceneLayout(v: FsView, mySide: Side): SceneLayout {
  const w = v.world
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  const at = (p: Vec): Placed => {
    const s = worldToScreen(p, mySide)
    return { ...s, depth: depthAt(s.y) }
  }
  const players = { mine: at(w.players[mySide]), rival: at(w.players[rival]) }
  const ball = at(w.ball)
  if (w.owner) ball.depth = players[w.owner === mySide ? 'mine' : 'rival'].depth + 0.5
  return {
    players,
    keepers: {
      mine: at({ x: w.keepers[mySide].x, y: keeperY(mySide) }),
      rival: at({ x: w.keepers[rival].x, y: keeperY(rival) }),
    },
    ball,
  }
}

/** Lienzo con el avatar de cuerpo entero en una postura (los porteros, con guantes y brazos quietos). */
function avatarCanvas(avatar: Avatar, keeper: boolean, pose: AvatarPose = {}): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = TEX_PX
  canvas.height = TEX_PX
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  drawAvatar(ctx, avatar, 0, 0, TEX_PX, keeper ? { ...pose, arms: 0 } : pose)
  if (keeper) {
    const k = TEX_PX / 100
    ctx.save()
    ctx.scale(k, k)
    ctx.lineWidth = 1.7
    ctx.strokeStyle = '#1c2129'
    ctx.fillStyle = '#f6f4ee'
    for (const hx of [26.5, 73.5]) {
      ctx.beginPath()
      ctx.arc(hx, 66, 4.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
  }
  return canvas
}

export type PitchRenderer = { draw(v: FsView): void; destroy(): void }

/**
 * `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y el campo se puede dibujar.
 * `avatars`: los de mi jugador y el rival (null = el de por defecto de su equipo).
 */
export function createPitchRenderer(
  Phaser: PhaserLib,
  parent: HTMLElement,
  mySide: Side,
  onReady?: () => void,
  avatars: Record<Team, Avatar | null> = { mine: null, rival: null },
): PitchRenderer {
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  let pitchG: G | null = null
  let ground: G | null = null
  let ballG: G | null = null
  let overlay: G | null = null
  const marks: Partial<Record<Team, G>> = {}
  type BodyId = 'mine' | 'rival' | 'kMine' | 'kRival'
  const bodies: Partial<Record<BodyId, Img>> = {}
  const anims: Record<BodyId, StrideAnimator> = {
    mine: createStrideAnimator(),
    rival: createStrideAnimator(),
    kMine: createStrideAnimator(),
    kRival: createStrideAnimator(),
  }
  /** Si cada jugador estaba cargando el chute en el fotograma anterior (para detectar el disparo). */
  const wasCharging: Record<Team, boolean> = { mine: false, rival: false }
  const texKey = (id: BodyId, frame: Frame) => `fs-avatar-${id}-${frame}`

  /** Coloca un cuerpo con su postura, bote e inclinación del fotograma. */
  function placeBody(id: BodyId, at: Placed, now: number, kicked = false, stunned = false): void {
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
  let pending: FsView | null = null
  /** Últimas posiciones de cada jugador mientras regatea (estela). */
  const trails: Record<Team, Vec[]> = { mine: [], rival: [] }

  function drawPitch(t: G) {
    const W = SCREEN_W
    const H = SCREEN_H
    t.fillStyle(C.surround).fillRect(-MX, -MT, W + 2 * MX, H + MT + PITCH_MARGIN.bottom)
    // Parqué: tablas verticales alternas.
    t.fillStyle(C.court).fillRect(0, 0, W, H)
    t.fillStyle(C.plank)
    for (let x = 0; x < W; x += 40) t.fillRect(x, 0, 20, H)
    // Áreas (semicírculo apoyado en la línea de gol) con su punto de penalti.
    t.fillStyle(C.area, 0.9)
    t.beginPath().arc(0, H / 2, AREA_R, -Math.PI / 2, Math.PI / 2).closePath().fillPath()
    t.beginPath().arc(W, H / 2, AREA_R, Math.PI / 2, (3 * Math.PI) / 2).closePath().fillPath()
    t.lineStyle(4, C.line, 0.95)
    t.beginPath().arc(0, H / 2, AREA_R, -Math.PI / 2, Math.PI / 2).strokePath()
    t.beginPath().arc(W, H / 2, AREA_R, Math.PI / 2, (3 * Math.PI) / 2).strokePath()
    t.fillStyle(C.line).fillCircle(120, H / 2, 4).fillCircle(W - 120, H / 2, 4)
    // Línea, círculo y punto central; bandas.
    t.lineBetween(W / 2, 0, W / 2, H)
    t.strokeCircle(W / 2, H / 2, CENTER_R)
    t.fillCircle(W / 2, H / 2, 5)
    t.strokeRect(0, 0, W, H)
    // Porterías, por detrás de la línea de gol, con red.
    for (const x0 of [-GOAL_DEPTH, W]) {
      t.fillStyle(C.goalBack).fillRect(x0, GOAL_T, GOAL_DEPTH, GOAL_W)
      t.lineStyle(1, C.net, 0.45)
      for (let y = GOAL_T + 10; y < GOAL_T + GOAL_W; y += 10) t.lineBetween(x0, y, x0 + GOAL_DEPTH, y)
      for (let x = x0 + 8; x < x0 + GOAL_DEPTH; x += 8) t.lineBetween(x, GOAL_T, x, GOAL_T + GOAL_W)
      t.lineStyle(5, C.line, 1).strokeRect(x0, GOAL_T, GOAL_DEPTH, GOAL_W)
    }
  }

  /** Sombra y anillo de color en el suelo, bajo los pies. */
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

  function drawPlayer(team: Team, p: Player, at: Placed, now: number, hasBall: boolean) {
    const fill = team === 'mine' ? C.mine : C.rival
    const dark = team === 'mine' ? C.mineDark : C.rivalDark
    const t = ground!
    // Regate: estela de posiciones recientes.
    const trail = trails[team]
    if (p.state === 'dribble') {
      trail.push({ x: at.x, y: at.y })
      if (trail.length > 6) trail.shift()
    } else trail.length = 0
    trail.forEach((q, i) => t.fillStyle(fill, 0.1 + 0.07 * i).fillEllipse(q.x, q.y, RING_RX * (1.2 + 0.12 * i), RING_RY * (1.2 + 0.12 * i)))
    // Descolocado: parpadea y le giran estrellas sobre la cabeza.
    const stunned = p.state === 'stunned'
    const alpha = stunned && Math.floor(now / 90) % 2 === 0 ? 0.45 : 1
    drawFootRing(t, at, fill)
    // Patada: deja de cargar y el balón ya no es suyo (si se lo roban no cuenta como chute).
    const kicked = wasCharging[team] && !p.charging && !hasBall
    wasCharging[team] = p.charging
    placeBody(team, at, now, kicked, stunned)
    bodies[team]?.setAlpha(alpha)
    // Marca de dirección: punta hacia donde encara, fuera del anillo. Va justo encima de su
    // propio cuerpo (si encara hacia arriba no la tapan sus piernas) y debajo de quien esté delante.
    const m = marks[team]
    if (m) {
      m.clear().setDepth(at.depth + 0.2)
      const f = worldDirToScreen(p.fx, p.fy, mySide)
      const len = Math.hypot(f.x, f.y) || 1
      const ux = f.x / len
      const uy = f.y / len
      const r = Math.hypot(ux * RING_RX, uy * RING_RY)
      const tip = { x: at.x + ux * (r + 12), y: at.y + uy * (r + 12) }
      const bl = { x: at.x + ux * (r + 1) - uy * 7, y: at.y + uy * (r + 1) + ux * 7 }
      const br = { x: at.x + ux * (r + 1) + uy * 7, y: at.y + uy * (r + 1) - ux * 7 }
      m.fillStyle(dark, alpha).fillTriangle(tip.x, tip.y, bl.x, bl.y, br.x, br.y)
      m.lineStyle(2, fill, alpha).strokeTriangle(tip.x, tip.y, bl.x, bl.y, br.x, br.y)
    }
    const o = overlay!
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const a = now / 180 + (i * 2 * Math.PI) / 3
        drawStar(o, at.x + Math.cos(a) * (PLAYER_R + 2), at.y - AVATAR_H - 2 + Math.sin(a) * 6, 6)
      }
    }
    // Carga del chute: barra bajo los pies.
    if (p.charging) {
      const bw = 46
      const x = at.x - bw / 2
      const y = at.y + RING_RY + 8
      o.fillStyle(C.chargeBack, 0.85).fillRect(x - 2, y - 2, bw + 4, 10)
      o.fillStyle(C.charge).fillRect(x, y, bw * Math.max(0, Math.min(1, p.charge)), 6)
    }
  }

  /** Anillo de recarga del regate (solo el jugador propio): se cierra cuando vuelve a estar listo. */
  function drawCooldown(p: Player, at: Vec) {
    if (p.dribbleCd <= 0) return
    const left = Math.min(1, p.dribbleCd / DRIBBLE_CD_MS)
    ground!.lineStyle(3, C.cooldown, 0.95)
    ellipseArc(ground!, at, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (1 - left))
  }

  function drawBall(b: Placed) {
    const t = ballG!
    t.clear().setDepth(b.depth)
    t.fillStyle(C.shadow, 0.3).fillEllipse(b.x + 3, b.y + 5, BALL_R * 2.2, BALL_R * 1.5)
    t.fillStyle(C.ball).fillCircle(b.x, b.y, BALL_R)
    t.fillStyle(C.ballMark).fillCircle(b.x, b.y, BALL_R * 0.35)
    t.lineStyle(1.5, C.ballMark, 0.8).strokeCircle(b.x, b.y, BALL_R)
  }

  function paint(v: FsView) {
    if (!ground) return
    const now = performance.now()
    const w = v.world
    const l = sceneLayout(v, mySide)
    ground.clear()
    overlay!.clear()
    drawFootRing(ground, l.keepers.mine, C.mine)
    drawFootRing(ground, l.keepers.rival, C.rival)
    placeBody('kMine', l.keepers.mine, now)
    placeBody('kRival', l.keepers.rival, now)
    drawPlayer('rival', w.players[rival], l.players.rival, now, w.owner === rival)
    drawPlayer('mine', w.players[mySide], l.players.mine, now, w.owner === mySide)
    drawCooldown(w.players[mySide], l.players.mine)
    drawBall(l.ball)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: SCREEN_W + 2 * MX,
    height: SCREEN_H + MT + PITCH_MARGIN.bottom,
    backgroundColor: '#14532d',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: {
      create(this: PhaserNS.Scene) {
        const layer = (depth: number) => this.add.graphics().setPosition(MX, MT).setDepth(depth)
        pitchG = layer(0)
        ground = layer(50)
        drawPitch(pitchG)
        const textures: [BodyId, Avatar, boolean][] = [
          ['mine', avatars.mine ?? defaultAvatar('mine'), false],
          ['rival', avatars.rival ?? defaultAvatar('rival'), false],
          ['kMine', keeperAvatar('mine'), true],
          ['kRival', keeperAvatar('rival'), true],
        ]
        for (const [id, avatar, keeper] of textures) {
          for (const frame of FRAMES) this.textures.addCanvas(texKey(id, frame), avatarCanvas(avatar, keeper, POSES[frame]))
          bodies[id] = this.add.image(-1000, -1000, texKey(id, 'stand')).setOrigin(0.5, FEET).setDisplaySize(BOX, BOX)
        }
        marks.mine = layer(0)
        marks.rival = layer(0)
        ballG = layer(0)
        overlay = layer(5000)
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
      pitchG = ground = ballG = overlay = null
      pending = null
      game.destroy(true)
    },
  }
}
