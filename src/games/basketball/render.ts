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
import { screenToField, type Cam } from '../court/camera'
import { fitArt, loadArt } from '../court/art'
import { createJuice } from '../court/juice'
import ballArt from './assets/ball.webp'
import hoopArt from './assets/hoop.webp'
import { createCourtView, type CourtViewport } from '../court/view'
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
  JUICE,
  PAINT,
  PLAYER_R,
  RIM,
  RIM_R,
  SHOT_FULL_MS,
  SHOT_IDEAL_MS,
  THREE_R,
} from './config'
import type { BcView } from './controller'
import { eventColor, matchEvents } from './events'
import {
  AVATAR_H,
  dunkPose,
  fakePose,
  followPose,
  jumpPose,
  layupPose,
  meterArc,
  meterWindow,
  FOLLOW_MS,
  type ShotPose,
} from './pose'
import { defense, greenWindow } from './shot'
import { prefersReducedMotion } from '../../ui/motion'
import type { Player, ShotTiming, Side, Vec, World } from './types'

type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image
export type { Team }
export { AVATAR_H, defaultAvatar }

export const COURT_COLORS = {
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
  meterGreen: 0x16d65a,
  meterEdge: 0xecfdf5,
  meterFill: 0xf8fafc,
  meterHot: 0x4ade80,
  needle: 0xffffff,
  cooldown: 0x38bdf8,
  star: 0xfde047,
}
const C = COURT_COLORS

/** Margen alrededor de la pista (u): arriba para la cabeza de quien pisa la banda, abajo para los pies. */
export const COURT_MARGIN = { x: 20, top: 48, bottom: 24 }
const MX = COURT_MARGIN.x
const MT = COURT_MARGIN.top

/** En la caja 100 × 100 de drawAvatar, los pies están en y ≈ 93 y la coronilla en y ≈ 8. */
const FEET = 0.93
const BOX = AVATAR_H / 0.85
const RING_RX = PLAYER_R + 2
const RING_RY = RING_RX * 0.5

/** El rótulo del tiro al soltar (ms) y cuánto se queda el medidor donde se soltó. */
export const LABEL_MS = 900
const HELD_METER_MS = 600
/** Hueco entre el rótulo y el centro de quien tira (el balón sale por el otro lado), y ancho supuesto. */
const LABEL_GAP = 18
const LABEL_W = 200
/** Alto de una línea del rótulo si el texto aún no se ha medido. */
const LABEL_H = 28
const LABEL_PAD = 8
const FLASH_MS = 280
/** Puntos de la estela verde de un tiro perfecto. */
const TRAIL_DOTS = 12
/** Sin fotogramas nuevos durante tanto, la sacudida y las partículas siguen solas (ms). */
const STALE_MS = 100
const TIMING_TEXT: Record<ShotTiming, string> = {
  veryEarly: 'Muy pronto',
  early: 'Un poco pronto',
  green: '¡Perfecto!',
  late: 'Un poco tarde',
  veryLate: 'Muy tarde',
}
const TIMING_COLOR: Record<ShotTiming, string> = {
  veryEarly: '#f87171',
  early: '#fbbf24',
  green: '#4ade80',
  late: '#fbbf24',
  veryLate: '#f87171',
}
/** Defensa a partir de la cual el tiro se ve «punteado» o «muy defendido». */
const CONTESTED = 0.25
const SMOTHERED = 0.65
const contestText = (c: number) => (c >= SMOTHERED ? 'Muy defendido' : c >= CONTESTED ? 'Punteado' : 'Libre')
/** La textura con los brazos arriba. */
const SHOOT_FRAME = 'shoot'
/** Cuántas u de pantalla sube el balón por cada u de z. */
const LIFT = 0.5
/** Dibujos de Blender: ancho (u) del balón con su contorno, y de la canasta con su centro en la pista. */
const BALL_ART = 26
const HOOP_ART = { x: 900, y: RIM.y, w: 64, h: 148 }
const SHOOT_WARN = 'Saca de la línea de 3'

/** Cuánto se ve el rótulo «+2/+3» (ms), cuánto sube (u) y colores según de quién es la canasta. */
export const BASKET_TEXT_MS = 1300
const BASKET_RISE = 56
const BASKET_FADE_MS = 400
const BASKET_T_COLORS = { mine: '#facc15', rival: '#f87171' }
/** Puntos del arco del tiro (el último cae en el aro). */
export const ARC_DOTS = 12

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

/** El medidor de `side`, de 0 a 1: relleno (`v`) y ventana verde de SU tiro, según lo que se ve. */
export function meterModel(w: World, side: Side): { v: number; g0: number; g1: number } {
  const p = w.players[side]
  const half = greenWindow(Math.hypot(RIM.x - p.x, RIM.y - p.y), defense(w, side), p.moving === true)
  return {
    v: Math.min(1, p.meterMs / SHOT_FULL_MS),
    g0: (SHOT_IDEAL_MS - half) / SHOT_FULL_MS,
    g1: (SHOT_IDEAL_MS + half) / SHOT_FULL_MS,
  }
}
type Meter = ReturnType<typeof meterModel>

/** ¿Soltar ahora el tiro de `side` sería «perfecto»? */
export function meterInGreen(w: World, side: Side): boolean {
  const { v, g0, g1 } = meterModel(w, side)
  return v >= g0 && v <= g1
}

/**
 * Arco punteado del tiro, de las manos (`from`) al aro (`to`), en coordenadas de pista: una parábola
 * hacia arriba en pantalla, con los puntos más grandes en el medio para sugerir la altura.
 */
export function shotArc(from: Vec, to: Vec, dots = ARC_DOTS): (Vec & { r: number })[] {
  const height = Math.min(140, 40 + 0.25 * Math.hypot(to.x - from.x, to.y - from.y))
  const out: (Vec & { r: number })[] = []
  for (let i = 1; i <= dots; i++) {
    const t = i / dots
    out.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t - height * 4 * t * (1 - t),
      r: 2.5 + 3.5 * Math.sin(Math.PI * t),
    })
  }
  return out
}

/** Cuánto parqué se pinta más allá de las bandas (u): el fondo de la pantalla sigue siendo suelo. */
const FLOOR_PAD = 1200
/** Margen (px) con el que el rótulo de la canasta se queda a la vista. */
const TEXT_PAD = 40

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
  viewport?: CourtViewport,
): CourtRenderer {
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  const view = createCourtView(parent, { w: COURT_W, h: COURT_H }, { x: MX, y: MT }, viewport, 'hoop')
  // Media pista: los dos atacan el mismo aro, así que la cámara mira siempre hacia él.
  const hoop = { x: RIM.x, y0: RIM.y, y1: RIM.y }
  let scene: PhaserNS.Scene | null = null
  let courtG: G | null = null
  let ground: G | null = null
  let ballG: G | null = null
  let overlay: G | null = null
  let warn: PhaserNS.GameObjects.Text | null = null
  /** Rótulo «+2/+3» (un único objeto, reutilizado), última canasta mostrada y cuándo empezó. */
  let basketText: PhaserNS.GameObjects.Text | null = null
  let basketSeen = 0
  let basketAt: number | null = null
  const bodies: Partial<Record<Team, Img>> = {}
  const anims: Record<Team, StrideAnimator> = { mine: createStrideAnimator(), rival: createStrideAnimator() }
  /** Sensación de canasta, mate, tapón y robo; `seen` es el fotograma anterior, para detectarlos. */
  const juice = createJuice(prefersReducedMotion)
  let seen: BcView | null = null
  let sparks: G | null = null
  let drawnAt = 0
  /** Lo último que se vio de cada uno armando el tiro: altura del salto y medidor. */
  const armed: Record<Team, { lift: number; meter: Meter | null }> = { mine: { lift: 0, meter: null }, rival: { lift: 0, meter: null } }
  /** Último tiro en suspensión soltado que se ha visto, con lo necesario para el rótulo y el gesto. */
  let release: { key: string; by: Side; at: number; lift: number; meter: Meter | null; timing?: ShotTiming; contest: number } | null = null
  let judge: PhaserNS.GameObjects.Text | null = null
  let guard: PhaserNS.GameObjects.Text | null = null
  /** Estela verde de un tiro perfecto (posiciones ya elevadas). */
  const greenTrail: Vec[] = []
  const trails: Record<Team, Vec[]> = { mine: [], rival: [] }
  let pending: BcView | null = null
  const texKey = (id: Team, frame: Frame | typeof SHOOT_FRAME) => `bc-avatar-${id}-${frame}`

  function placeBody(id: Team, at: Placed, now: number, stunned: boolean, pose: ShotPose | null): void {
    const body = bodies[id]
    const a = anims[id].update(at, now)
    if (!body) return
    const frame = stunned ? 'stand' : pose ? (pose.up ? SHOOT_FRAME : 'stand') : a.frame
    const tilt = stunned ? Math.sin(now / 70) * 0.12 : pose ? 0 : a.tilt
    body
      .setTexture(texKey(id, frame))
      .setDisplaySize(BOX, BOX * (pose?.squash ?? 1))
      .setPosition(at.x + MX, at.y + MT + (stunned ? 0 : pose ? -pose.lift : a.bob))
      .setRotation(tilt)
      .setDepth(at.depth)
  }

  /** La postura de tiro de `side` en este fotograma, o null si anda normal. */
  function shotPose(team: Team, w: World, side: Side, now: number): (ShotPose & { at?: Vec; ball?: Vec }) | null {
    const p = w.players[side]
    if (p.state === 'stunned') return null
    if (p.state === 'shooting') return jumpPose(p.meterMs)
    if (p.state === 'fake') return fakePose(p.stateMs)
    const sh = w.shot
    if (sh && sh.by === side && sh.kind === 'dunk') return dunkPose(sh.from, sh.t / sh.T)
    if (sh && sh.by === side && sh.kind === 'layup') return layupPose(sh.t / sh.T)
    if (release && release.by === side && now - release.at < FOLLOW_MS) return followPose(now - release.at, armed[team].lift)
    return null
  }

  /** Balón y canasta de Blender, cuando llegan. */
  let ballImg: Img | null = null
  let rolled: Vec | null = null

  async function useArt() {
    const art = await loadArt({ ball: ballArt, hoop: hoopArt })
    if (!art || !scene || !courtG) return
    scene.textures.addCanvas('bc-ball', fitArt(art.ball, BALL_ART))
    scene.textures.addCanvas('bc-hoop', fitArt(art.hoop, HOOP_ART.w))
    ballImg = scene.add.image(-1000, -1000, 'bc-ball')
    scene.add.image(HOOP_ART.x + MX, HOOP_ART.y + MT, 'bc-hoop').setDisplaySize(HOOP_ART.w, HOOP_ART.h).setDepth(1)
    courtG.clear()
    drawCourt(courtG)
    if (pending) paint(pending)
  }

  function drawCourt(t: G) {
    const W = COURT_W
    const H = COURT_H
    // Parqué: tablas verticales alternas, también fuera de las bandas. El color de base es el del
    // fondo del juego (`backgroundColor`): pintarlo aquí otra vez costaba una pantalla por fotograma.
    t.fillStyle(C.plank)
    for (let x = -FLOOR_PAD; x < W + FLOOR_PAD; x += 40) t.fillRect(x, -FLOOR_PAD, 20, H + 2 * FLOOR_PAD)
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
    if (ballImg) {
      // La canasta es una imagen: aquí solo su sombra en el suelo.
      t.fillStyle(C.shadow, 0.16).fillRoundedRect(BOARD_X + 6, BOARD_Y0 + 14, 9, BOARD_Y1 - BOARD_Y0, 4)
      t.lineStyle(6, C.shadow, 0.14).strokeCircle(RIM.x + 7, RIM.y + 12, RIM_R)
      return
    }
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

  /** Tramo `t0`–`t1` del medidor curvo, de grosor `width`, como polígono. */
  function meterStrip(m: ReturnType<typeof meterArc>, t0: number, t1: number, width: number): Vec[] {
    const n = 14
    const left: Vec[] = []
    const right: Vec[] = []
    for (let i = 0; i <= n; i++) {
      const q = m.at(t0 + ((t1 - t0) * i) / n)
      left.push({ x: q.x - width / 2, y: q.y })
      right.push({ x: q.x + width / 2, y: q.y })
    }
    return [...left, ...right.reverse()]
  }

  /**
   * Medidor curvo junto a quien tira: el relleno subiendo, la ventana verde encima (siempre a la
   * vista) y un marcador en la punta del relleno.
   */
  function drawMeter(o: G, meter: Meter, feet: Vec, zoom: number, perfect: boolean) {
    const m = meterArc(feet, zoom)
    const { g0, g1, v } = meter
    const w = m.width
    const pad = w * 0.18
    const inGreen = perfect || (v >= g0 && v <= g1)
    o.fillStyle(C.meterBack, 0.8).fillPoints(meterStrip(m, -pad / m.height, 1 + pad / m.height, w + 2 * pad), true)
    o.fillStyle(inGreen ? C.meterHot : C.meterFill, 1).fillPoints(meterStrip(m, 0, v, w * 0.6), true)
    const win = meterStrip(m, ...meterWindow(g0, g1, m.height, zoom), w * 1.3)
    // Con la punta dentro, la ventana se enciende con un halo.
    if (inGreen) o.lineStyle(w * 0.6, C.meterHot, 0.99).strokePoints(win, true)
    o.fillStyle(C.meterGreen, 1).fillPoints(win, true)
    o.lineStyle(Math.max(1.2 / zoom, w * 0.1), C.meterEdge, 1).strokePoints(win, true)
    // La punta del relleno: flecha por fuera y muescas a los lados. La raya cruza la barra solo
    // fuera de la ventana, para no taparla.
    const tip = m.at(v)
    const half = w * 1.05
    const mark = (from: number, to: number) => {
      o.lineStyle(w * 0.36, C.meterBack, 1).lineBetween(tip.x + from, tip.y, tip.x + to, tip.y)
      o.lineStyle(w * 0.18, C.needle, 1).lineBetween(tip.x + from, tip.y, tip.x + to, tip.y)
    }
    if (inGreen) {
      mark(-half, -w * 0.75)
      mark(w * 0.75, half)
    } else mark(-half, half)
    const x = tip.x + m.side * half
    o.fillStyle(C.needle, 1).fillTriangle(x, tip.y, x + m.side * w * 0.6, tip.y - w * 0.45, x + m.side * w * 0.6, tip.y + w * 0.45)
  }

  function drawPlayer(team: Team, w: World, side: Side, at: Placed, now: number, pose: ShotPose | null, zoom: number) {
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
    placeBody(team, at, now, stunned, pose)
    bodies[team]?.setAlpha(alpha)
    const ov = overlay!
    if (stunned) {
      for (let i = 0; i < 3; i++) {
        const a = now / 180 + (i * 2 * Math.PI) / 3
        drawStar(ov, at.x + Math.cos(a) * (PLAYER_R + 2), at.y - AVATAR_H - 2 + Math.sin(a) * 6, 6)
      }
    }
    if (p.state !== 'shooting') {
      armed[team].meter = null
      return
    }
    armed[team].lift = pose?.lift ?? 0
    // El medidor y el arco del tiro, solo de quien tira.
    if (team !== 'mine') return
    const meter = meterModel(w, side)
    armed[team].meter = meter
    drawMeter(ov, meter, at, zoom, false)
    const color = meterInGreen(w, side) ? C.meterGreen : C.needle
    for (const d of shotArc({ x: at.x, y: at.y - (pose?.lift ?? 0) - (pose?.ballH ?? 0) }, { x: RIM.x, y: RIM.y - 8 })) {
      ov.fillStyle(color, 0.9).fillCircle(d.x, d.y, d.r)
    }
  }

  /** Un tiro en suspensión recién soltado: guarda lo necesario para el rótulo, el destello y el gesto. */
  function watchRelease(w: World, now: number) {
    const sh = w.shot
    if (!sh || (sh.kind ?? 'jump') !== 'jump') return
    const key = `${sh.by}:${sh.n}`
    if (release?.key === key) return
    const team: Team = sh.by === mySide ? 'mine' : 'rival'
    const meter = armed[team].meter
    // El medidor se queda donde se soltó; lo que viaja con el tiro manda si difiere por un fotograma.
    const held = meter && { ...meter }
    if (held) {
      if (sh.timing === 'green') held.v = Math.max(held.g0, Math.min(held.g1, held.v))
      if (sh.timing === 'veryLate') held.v = Math.max(held.v, held.g1)
    }
    release = { key, by: sh.by, at: now, lift: armed[team].lift, meter: held, timing: sh.timing, contest: sh.contest ?? 0 }
    greenTrail.length = 0
  }

  /** Destello y medidor congelado del tiro recién soltado, y el rótulo sobre quien tira. */
  function drawRelease(v: BcView, now: number, cam: Cam, feet: Record<Team, Vec>, lifts: Record<Team, number>) {
    const r = release
    const age = r ? now - r.at : Infinity
    if (!r || !r.timing || age >= LABEL_MS) {
      judge?.setVisible(false)
      guard?.setVisible(false)
      return
    }
    const team: Team = r.by === mySide ? 'mine' : 'rival'
    const at = feet[team]
    const ov = overlay!
    const perfect = r.timing === 'green'
    if (team === 'mine' && r.meter && age < HELD_METER_MS && v.world.players[r.by].state !== 'shooting') {
      drawMeter(ov, r.meter, at, cam.zoom, perfect)
    }
    if (perfect && age < FLASH_MS && !prefersReducedMotion()) {
      const k = age / FLASH_MS
      const c = { x: at.x, y: at.y - r.lift - AVATAR_H }
      ov.lineStyle(6 * (1 - k) + 1, C.meterHot, 1 - k).strokeCircle(c.x, c.y, 16 + 46 * k)
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4
        const d0 = 24 + 40 * k
        ov.lineBetween(c.x + Math.cos(a) * d0, c.y + Math.sin(a) * d0, c.x + Math.cos(a) * (d0 + 16), c.y + Math.sin(a) * (d0 + 16))
      }
    }
    if (!judge || !guard) return
    // Con la cámara lejos, el texto crece para que se lea.
    const k = Math.max(1, Math.min(2, 0.75 / cam.zoom))
    judge.setText(TIMING_TEXT[r.timing]).setColor(TIMING_COLOR[r.timing]).setScale(k)
    guard.setText(contestText(r.contest)).setScale(k)
    // De la primera línea al pie de la segunda, que va 24 u más abajo.
    const below = 24 * k + ((guard.height || LABEL_H) * k) / 2
    const l = labelSpot(cam, at, lifts[team], k, (judge.width || LABEL_W) * k, below)
    for (const [text, dy] of [[judge, 0], [guard, 24 * k]] as const) {
      text.setOrigin(l.originX, 0.5).setPosition(l.x + MX, l.y + MT + dy).setVisible(true)
    }
  }

  /**
   * Dónde va el rótulo sin tapar el balón, que sale hacia arriba y hacia el aro: arriba y al lado
   * contrario del aro; si ahí no cabe (`width`, u), bajo los pies, sin salirse por abajo (`below`, u).
   */
  function labelSpot(cam: Cam, feet: Vec, lift: number, k: number, width: number, below: number): { x: number; y: number; originX: number } {
    const meter = meterArc(feet, cam.zoom)
    const side = meter.side
    const shown = view.camera()!.view
    const inset = view.insets()
    const min = screenToField(cam, shown, { x: inset.left + LABEL_PAD, y: inset.top + LABEL_PAD })
    const max = screenToField(cam, shown, { x: shown.w - inset.right - LABEL_PAD, y: shown.h - inset.bottom - LABEL_PAD })
    const x = feet.x + side * LABEL_GAP
    if (side < 0 ? x - width >= min.x : x + width <= max.x) {
      const top = Math.max(meter.height, AVATAR_H + lift)
      return { x, y: Math.max(min.y + 14 * k, feet.y - top - 40 * k), originX: side < 0 ? 1 : 0 }
    }
    const centre = Math.min(max.x - width / 2, Math.max(min.x + width / 2, feet.x))
    return { x: centre, y: Math.min(max.y - below, feet.y + RING_RY + 22 * k), originX: 0.5 }
  }

  /** `at` (u de pista) metido en lo que se ve, con `padX`/`padY` px de margen. */
  function clampToView(cam: Cam, at: Vec, padX: number, padY: number): Vec {
    const shown = view.camera()!.view
    const inset = view.insets()
    const min = screenToField(cam, shown, { x: inset.left + padX, y: inset.top + padY })
    const max = screenToField(cam, shown, { x: shown.w - inset.right - padX, y: shown.h - inset.bottom - padY })
    return { x: Math.min(max.x, Math.max(min.x, at.x)), y: Math.min(max.y, Math.max(min.y, at.y)) }
  }

  /** «+2»/«+3» sobre el aro al cambiar `lastBasket`; con movimiento reducido no sube ni se desvanece. */
  function drawBasketText(v: BcView, now: number, cam: Cam) {
    const b = v.lastBasket
    if (b && b.n !== basketSeen) {
      basketSeen = b.n
      basketAt = now
      basketText?.setText(`+${b.points}`).setColor(b.by === mySide ? BASKET_T_COLORS.mine : BASKET_T_COLORS.rival)
    }
    if (!basketText) return
    const age = basketAt === null ? Infinity : now - basketAt
    if (age >= BASKET_TEXT_MS) {
      basketAt = null
      basketText.setVisible(false)
      return
    }
    basketText.setVisible(true)
    // Sobre el aro; si el aro queda fuera de la vista, en el borde más cercano.
    const min = clampToView(cam, { x: -1e6, y: -1e6 }, TEXT_PAD, TEXT_PAD)
    const p = clampToView(cam, { x: RIM.x, y: Math.max(min.y + BASKET_RISE, RIM.y - 44) }, TEXT_PAD, TEXT_PAD)
    const x = p.x + MX
    const y = p.y + MT
    if (prefersReducedMotion()) {
      basketText.setPosition(x, y).setAlpha(1)
      return
    }
    basketText.setPosition(x, y - BASKET_RISE * Math.min(1, age / (BASKET_TEXT_MS - BASKET_FADE_MS)))
    basketText.setAlpha(age > BASKET_TEXT_MS - BASKET_FADE_MS ? (BASKET_TEXT_MS - age) / BASKET_FADE_MS : 1)
  }

  /** Anillo de recarga del crossover (solo el propio): se cierra cuando vuelve a estar listo. */
  function drawCooldown(p: Player, at: Vec) {
    if (p.dribbleCd <= 0) return
    const left = Math.min(1, p.dribbleCd / DRIBBLE_CD_MS)
    ground!.lineStyle(3, C.cooldown, 0.95)
    ellipseArc(ground!, at, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (1 - left))
  }

  /** `h`: cuánto más arriba se dibuja que su altura de vuelo (en las manos o saliendo de ellas). */
  function drawBall(b: Placed & { z: number }, h: number, green: boolean) {
    const t = ballG!
    const s = ballScale(b.z)
    const r = BALL_R * s
    t.clear().setDepth(b.depth)
    // Sombra en el suelo: más pequeña y tenue cuanto más alto.
    t.fillStyle(C.shadow, Math.max(0.12, 0.3 - (b.z + h) / 900)).fillEllipse(b.x + 2, b.y + 4, BALL_R * 2.2, BALL_R * 1.2)
    const by = b.y - b.z * LIFT - h
    if (green) {
      greenTrail.push({ x: b.x, y: by })
      if (greenTrail.length > TRAIL_DOTS) greenTrail.shift()
      greenTrail.forEach((q, i) => {
        const k = (i + 1) / greenTrail.length
        t.fillStyle(C.meterHot, 0.7 * k).fillCircle(q.x, q.y, r * (0.35 + 0.85 * k))
      })
    } else greenTrail.length = 0
    if (ballImg) {
      // Rueda con lo que se mueve en pantalla.
      if (rolled) ballImg.rotation += Math.max(-0.6, Math.min(0.6, (b.x - rolled.x + (by - rolled.y) * 0.5) / (BALL_R * 1.6)))
      rolled = { x: b.x, y: by }
      ballImg.setPosition(b.x + MX, by + MT).setDisplaySize(BALL_ART * s, BALL_ART * s).setDepth(b.depth + 0.01)
      return
    }
    t.fillStyle(C.ball).fillCircle(b.x, by, r)
    t.lineStyle(1.5, C.ballLine, 0.9).strokeCircle(b.x, by, r)
    t.lineBetween(b.x - r, by, b.x + r, by)
    t.lineBetween(b.x, by - r, b.x, by + r)
  }

  function feel(v: BcView, now: number) {
    for (const e of matchEvents(seen, v)) {
      const fx: { shake?: { px: number; ms: number }; freezeMs?: number; vibrateMs?: number; particles?: number } = JUICE[e.kind]
      const color = eventColor(e.by, mySide, { mine: C.mine, rival: C.rival, neutral: 0xffffff })
      juice.add({ ...fx, ...(fx.particles ? { burst: { x: e.at.x, y: e.at.y, color, count: fx.particles } } : {}) }, now)
    }
    seen = v
  }

  function drawSparks(now: number) {
    sparks!.clear()
    for (const p of juice.particles(now)) sparks!.fillStyle(p.color, p.alpha).fillCircle(p.x, p.y, p.r)
  }

  function paint(v: BcView) {
    if (!ground || !scene) return
    const now = performance.now()
    drawnAt = now
    const w = v.world
    feel(v, now)
    // Micropausa: se queda el fotograma anterior (la partida sigue por debajo).
    if (juice.frozen(now)) {
      view.nudge(scene, juice.offset(now))
      drawSparks(now)
      const c = view.camera()
      if (c) drawBasketText(v, now, c.cam)
      return
    }
    watchRelease(w, now)
    const l = sceneLayout(v, mySide)
    const sides: Record<Team, Side> = { mine: mySide, rival }
    const poses = { mine: shotPose('mine', w, mySide, now), rival: shotPose('rival', w, rival, now) }
    // En el mate el cuerpo vuela hasta el aro: se dibuja donde dice la postura.
    const drawn = (team: Team): Placed => {
      const at = poses[team]?.at
      return at ? { x: at.x, y: at.y, depth: depthAt(at.y) } : l.players[team]
    }
    const at = { mine: drawn('mine'), rival: drawn('rival') }
    const me = at.mine

    // El balón: en las manos de quien arma o amaga, o saliendo de ellas si acaba de tirar.
    const ball = { ...l.ball }
    let h = 0
    for (const team of ['rival', 'mine'] as const) {
      const pose = poses[team]
      const side = sides[team]
      if (!pose) continue
      const p = w.players[side]
      if (w.owner === side && !w.shot && (p.state === 'shooting' || p.state === 'fake')) {
        Object.assign(ball, { x: at[team].x, y: at[team].y, z: 0, depth: at[team].depth + 0.5 })
        h = pose.ballH + pose.lift
      } else if (w.shot?.by === side && pose.ball) {
        Object.assign(ball, { x: pose.ball.x, y: pose.ball.y, z: 0 })
        h = pose.ballH
      }
    }
    const sh = w.shot
    if (sh && sh.kind !== 'dunk') {
      const team: Team = sh.by === mySide ? 'mine' : 'rival'
      const lift = sh.kind === 'layup' ? (poses[team]?.lift ?? 0) : armed[team].lift
      h = (AVATAR_H + lift) * Math.max(0, 1 - sh.t / sh.T)
    }

    // El balón se dibuja elevado según su altura.
    const by = ball.y - ball.z * LIFT - h
    const br = BALL_R * ballScale(ball.z)
    const cam = view.follow(scene, {
      me,
      ball: l.ball,
      toward: RIM,
      goal: hoop,
      bodies: [
        { x0: me.x - RING_RX, y0: me.y - AVATAR_H - (poses.mine?.lift ?? 0), x1: me.x + RING_RX, y1: me.y + RING_RY },
        { x0: ball.x - br, y0: by - br, x1: ball.x + br, y1: by + br },
      ],
    })
    view.nudge(scene, juice.offset(now))
    ground.clear()
    overlay!.clear()
    const lifts = { mine: poses.mine?.lift ?? 0, rival: poses.rival?.lift ?? 0 }
    drawPlayer('rival', w, rival, at.rival, now, poses.rival, cam.zoom)
    drawPlayer('mine', w, mySide, at.mine, now, poses.mine, cam.zoom)
    drawCooldown(w.players[mySide], at.mine)
    drawBall(ball, h, sh !== null && sh.timing === 'green' && !prefersReducedMotion())
    drawSparks(now)
    drawRelease(v, now, cam, at, lifts)
    // «Saca de la línea de 3» sobre mi jugador.
    const show = w.mustClear === mySide
    warn?.setVisible(show)
    if (show) warn?.setPosition(at.mine.x + MX, at.mine.y + MT - AVATAR_H - 10)
    drawBasketText(v, now, cam)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    ...view.config(),
    backgroundColor: '#c98a4b',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.NONE },
    scene: {
      create(this: PhaserNS.Scene) {
        scene = this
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
          this.textures.addCanvas(texKey(id, SHOOT_FRAME), avatarCanvas(avatar, { pose: { raise: true } }))
          bodies[id] = this.add.image(-1000, -1000, texKey(id, 'stand')).setOrigin(0.5, FEET).setDisplaySize(BOX, BOX)
        }
        ballG = layer(0)
        overlay = layer(5000)
        sparks = layer(5500)
        const label = (text: string, fontFamily: string, fontSize: string, strokeThickness: number) =>
          this.add
            .text(-1000, -1000, text, { fontFamily, fontSize, fontStyle: 'bold', color: '#ffffff', stroke: '#000000', strokeThickness })
            .setOrigin(0.5)
            .setDepth(6000)
            .setVisible(false)
        judge = label('', '"Casa Rótulo", sans-serif', '34px', 6)
        guard = label('', '"Casa Texto", system-ui, sans-serif', '18px', 4)
        warn = this.add
          .text(-1000, -1000, SHOOT_WARN, {
            fontFamily: '"Casa Texto", system-ui, sans-serif',
            fontStyle: 'bold',
            fontSize: '26px',
            color: '#fde047',
            backgroundColor: 'rgba(0,0,0,0.75)',
            padding: { x: 8, y: 3 },
          })
          .setOrigin(0.5, 1)
          .setDepth(6000)
          .setVisible(false)
        basketText = this.add
          .text(RIM.x + MX, RIM.y + MT - 44, '+2', {
            fontFamily: '"Casa Rótulo", sans-serif',
            fontSize: '64px',
            color: BASKET_T_COLORS.mine,
            stroke: '#000000',
            strokeThickness: 8,
          })
          .setOrigin(0.5)
          .setDepth(6000)
          .setVisible(false)
        if (pending) paint(pending)
        onReady?.()
        void useArt()
      },
      // Sin fotogramas nuevos (partido acabado), la sacudida y las partículas terminan solas.
      update() {
        const now = performance.now()
        if (!scene || now - drawnAt < STALE_MS) return
        view.nudge(scene, juice.offset(now))
        drawSparks(now)
      },
    },
  })

  view.watch(game, () => {
    if (pending) paint(pending)
  })

  return {
    draw(v) {
      pending = v
      paint(v)
    },
    destroy() {
      view.destroy()
      scene = null
      courtG = ground = ballG = overlay = sparks = null
      ballImg = null
      warn = basketText = judge = guard = null
      pending = null
      game.destroy(true)
    },
  }
}
