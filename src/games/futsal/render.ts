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
import { fitArt, loadArt } from '../court/art'
import { createJuice } from '../court/juice'
import ballArt from './assets/ball.webp'
import goalArt from './assets/goal.webp'
import { createStrideAnimator, FRAMES, POSES, type Frame, type StrideAnimator } from '../court/anim'
import { avatarCanvas, defaultAvatar, type Team } from '../court/avatars'
import type { Cam, Size } from '../court/camera'
import { createCourtView, type CourtViewport } from '../court/view'
import { BALL_R, DRIBBLE_CD_MS, GOAL_W, JUICE, PLAYER_R, SHOT_MIN, keeperY } from './config'
import { matchEvents } from './events'
import { prefersReducedMotion } from '../../ui/motion'
import type { FsView } from './controller'
import { PITCH_MARGIN, SCREEN_H, SCREEN_W, worldDirToScreen, worldToScreen } from './screen'
import { shotDir } from './physics'
import type { Player, Side, Vec } from './types'

type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image
export type { Team }
export { defaultAvatar }

export const PITCH_COLORS = {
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

export { PITCH_MARGIN }
const MX = PITCH_MARGIN.x
const MT = PITCH_MARGIN.top
/** Cuánto se ve el rótulo «¡GOL!» (ms) y puntos máximos de la estela del balón. */
export const GOAL_TEXT_MS = 1600
export const TRAIL_MAX = 12
/** Velocidad (u/s) del balón suelto a partir de la cual deja estela. */
const TRAIL_SPEED = SHOT_MIN * 0.8
const GOAL_POP_MS = 260
/** Tanto tiempo sin fotograma es que la partida ya no dibuja (ms). */
const STALE_MS = 50
const GOAL_FADE_MS = 400
const GOAL_T_COLORS = { mine: '#facc15', rival: '#f87171' }
const GOAL_DEPTH = 26
/** Dibujos de Blender: ancho (u) del balón con su contorno y sus fotogramas de una vuelta; portería con márgenes. */
const BALL_ART = 22
const BALL_FRAMES = 12
const BALL_TURN = 2 * Math.PI * BALL_R
const GOAL_ART = { w: 40, h: 200 }
const GOAL_T = (SCREEN_H - GOAL_W) / 2
const AREA_R = GOAL_W / 2 + 60
const CENTER_R = 80

/** Alto visible del avatar (de los pies a la coronilla): ~2,6 × PLAYER_R. */
export const AVATAR_H = Math.round(3.6 * PLAYER_R)
/** En la caja 100 × 100 de drawAvatar, los pies están en y ≈ 93 y la coronilla en y ≈ 8. */
const FEET = 0.93
const BOX = AVATAR_H / 0.85
/** Anillo del suelo (elipse por la perspectiva). */
const RING_RX = PLAYER_R + 2
const RING_RY = RING_RX * 0.5

const KEEPERS: Record<Team, Avatar> = {
  mine: { skin: 2, hair: 0, hairColor: '#1f1a17', shirt: '#3fae5a', shorts: '#2a2d34', number: 1, shoes: 1 },
  rival: { skin: 0, hair: 2, hairColor: '#8c5a2b', shirt: '#7b4fd6', shorts: '#2a2d34', number: 1, shoes: 1 },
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

/**
 * Flecha de chute (polígono, en coordenadas de pantalla del campo) delante del jugador `at`,
 * hacia `dir` (en pantalla). Su largo crece con la carga; sin carga no hay flecha.
 */
export function shotArrow(at: Vec, dir: Vec, charge: number): Vec[] | null {
  if (!(charge > 0)) return null
  const len = Math.hypot(dir.x, dir.y) || 1
  const ux = dir.x / len
  const uy = dir.y / len
  const c = Math.min(1, charge)
  const start = 44
  const shaft = 18 + 96 * c
  const head = 24
  const hw = 15
  const sw = 5
  const at2 = (d: number, w: number): Vec => ({ x: at.x + ux * d - uy * w, y: at.y + uy * d + ux * w })
  return [at2(start, -sw), at2(start + shaft, -sw), at2(start + shaft, -hw), at2(start + shaft + head, 0), at2(start + shaft, hw), at2(start + shaft, sw), at2(start, sw)]
}

/** Cuánto parqué se pinta más allá de las bandas (u): el fondo de la pantalla sigue siendo suelo. */
const FLOOR_PAD = 1200

export type PitchRenderer = {
  draw(v: FsView): void
  /** La cámara del último fotograma y el tamaño de la vista (para apuntar con el ratón). */
  camera(): { cam: Cam; view: Size } | null
  destroy(): void
}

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
  viewport?: CourtViewport,
): PitchRenderer {
  const rival: Side = mySide === 'host' ? 'guest' : 'host'
  const view = createCourtView(parent, { w: SCREEN_W, h: SCREEN_H }, { x: MX, y: MT }, viewport)
  // Cada uno ataca hacia la derecha: mi portería es la de la izquierda.
  const myGoal = { x: 0, y0: GOAL_T, y1: GOAL_T + GOAL_W }
  const rivalGoal = { x: SCREEN_W, y0: GOAL_T, y1: GOAL_T + GOAL_W }
  let scene: PhaserNS.Scene | null = null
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
  /** Sensación de gol, robo y poste; `seen` es el fotograma anterior, para detectarlos. */
  const juice = createJuice(prefersReducedMotion)
  let seen: FsView | null = null
  let sparks: G | null = null
  let drawnAt = 0
  /** Rótulo «¡GOL!» (un único objeto, reutilizado), último gol mostrado y cuándo empezó. */
  let goalText: PhaserNS.GameObjects.Text | null = null
  let goalSeen = 0
  let goalAt: number | null = null
  /** Últimas posiciones (de pantalla) del balón rápido; la más reciente al final. */
  const ballTrail: Vec[] = []
  /** Últimas posiciones de cada jugador mientras regatea (estela). */
  const trails: Record<Team, Vec[]> = { mine: [], rival: [] }

  /** Balón y porterías de Blender, cuando llegan. */
  let ballImg: Img | null = null
  let rolledAt: Vec | null = null
  let rolled = 0

  async function useArt() {
    const art = await loadArt({ ball: ballArt, goal: goalArt })
    if (!art || !scene || !pitchG) return
    const sheet = fitArt(art.ball, BALL_ART, BALL_FRAMES)
    const tex = scene.textures.addCanvas('fs-ball', sheet)
    for (let i = 0; i < BALL_FRAMES; i++) tex?.add(i, 0, i * sheet.height, 0, sheet.height, sheet.height)
    scene.textures.addCanvas('fs-goal', fitArt(art.goal, GOAL_ART.w))
    ballImg = scene.add.image(-1000, -1000, 'fs-ball', 0).setDisplaySize(BALL_ART, BALL_ART)
    for (const left of [true, false])
      scene.add
        .image(MX + (left ? -GOAL_DEPTH / 2 : SCREEN_W + GOAL_DEPTH / 2), MT + SCREEN_H / 2, 'fs-goal')
        .setDisplaySize(GOAL_ART.w, GOAL_ART.h)
        .setFlipX(!left)
        .setDepth(1)
    pitchG.clear()
    drawPitch(pitchG)
    if (pending) paint(pending)
  }

  /** El balón rueda: el fotograma sale de lo recorrido y el giro, de hacia dónde va. */
  function rollBall(b: Placed) {
    const img = ballImg!
    const d = rolledAt ? Math.hypot(b.x - rolledAt.x, b.y - rolledAt.y) : 0
    if (!rolledAt || d > 0.4) {
      if (rolledAt && d < 200) {
        img.setRotation(Math.atan2(b.y - rolledAt.y, b.x - rolledAt.x))
        // Muy rápido, los fotogramas parecerían ir hacia atrás: como mucho, un tercio de vuelta por fotograma.
        rolled += Math.min(d, BALL_TURN / 3)
      }
      rolledAt = { x: b.x, y: b.y }
    }
    img.setFrame(Math.floor((rolled / BALL_TURN) * BALL_FRAMES) % BALL_FRAMES, false, false)
    img.setPosition(b.x + MX, b.y + MT).setDepth(b.depth + 0.01)
  }

  function drawPitch(t: G) {
    const W = SCREEN_W
    const H = SCREEN_H
    // Parqué: tablas verticales alternas, también fuera de las bandas. El color de base es el del
    // fondo del juego (`backgroundColor`): pintarlo aquí otra vez costaba una pantalla por fotograma.
    t.fillStyle(C.plank)
    for (let x = -FLOOR_PAD; x < W + FLOOR_PAD; x += 40) t.fillRect(x, -FLOOR_PAD, 20, H + 2 * FLOOR_PAD)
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
    if (ballImg) return // las porterías son imágenes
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

  function drawPlayer(team: Team, p: Player, at: Placed, now: number, hasBall: boolean, aim: Vec | null, aimDir: Vec | null = null) {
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
    // Flecha de chute (solo la mía): hacia donde encaro, más larga cuanto más cargo.
    if (team === 'mine' && p.charging) {
      const dir = shotDir(p, aim, aimDir)
      const arrow = shotArrow(at, worldDirToScreen(dir.x, dir.y, mySide), p.charge)
      if (arrow) {
        const hot = Math.max(0, Math.min(1, p.charge))
        const color = hot < 0.5 ? C.star : hot < 0.85 ? C.charge : 0xef4444
        o.fillStyle(color, 0.8).fillPoints(arrow, true)
        o.lineStyle(2, 0x111827, 0.7).strokePoints(arrow, true)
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
    if (ballImg) return rollBall(b)
    t.fillStyle(C.ball).fillCircle(b.x, b.y, BALL_R)
    t.fillStyle(C.ballMark).fillCircle(b.x, b.y, BALL_R * 0.35)
    t.lineStyle(1.5, C.ballMark, 0.8).strokeCircle(b.x, b.y, BALL_R)
  }

  /** Estela del balón suelto y rápido: segmentos que se afinan y desvanecen hacia atrás (≤ TRAIL_MAX puntos). */
  function drawTrail(v: FsView, ball: Vec) {
    const b = v.world.ball
    const fast = v.world.owner === null && Math.hypot(b.vx, b.vy) >= TRAIL_SPEED
    if (fast) {
      ballTrail.push({ x: ball.x, y: ball.y })
      if (ballTrail.length > TRAIL_MAX) ballTrail.shift()
    } else if (ballTrail.length) ballTrail.shift()
    const n = ballTrail.length
    for (let i = 1; i < n; i++) {
      const k = i / n
      ground!.lineStyle(2 + k * (BALL_R * 1.4), C.ball, 0.12 + 0.4 * k)
      ground!.lineBetween(ballTrail[i - 1].x, ballTrail[i - 1].y, ballTrail[i].x, ballTrail[i].y)
    }
  }

  /** «¡GOL!»: aparece al cambiar `lastGoal`; con movimiento reducido no hay escala ni fundido. */
  function drawGoalText(v: FsView, now: number) {
    const g = v.lastGoal
    if (g && g.n !== goalSeen) {
      goalSeen = g.n
      goalAt = now
      goalText?.setColor(g.by === mySide ? GOAL_T_COLORS.mine : GOAL_T_COLORS.rival)
    }
    if (!goalText) return
    const age = goalAt === null ? Infinity : now - goalAt
    if (age >= GOAL_TEXT_MS) {
      goalAt = null
      goalText.setVisible(false)
      return
    }
    goalText.setVisible(true)
    if (prefersReducedMotion()) {
      goalText.setScale(1).setAlpha(1)
      return
    }
    const pop = Math.min(1, age / GOAL_POP_MS)
    goalText.setScale(0.5 + 0.5 * (1 - (1 - pop) * (1 - pop)))
    goalText.setAlpha(age > GOAL_TEXT_MS - GOAL_FADE_MS ? (GOAL_TEXT_MS - age) / GOAL_FADE_MS : 1)
  }

  /** Lo que ocupa en pantalla quien está de pie en `at`. */
  const bodyBox = (at: Vec) => ({ x0: at.x - RING_RX, y0: at.y - AVATAR_H, x1: at.x + RING_RX, y1: at.y + RING_RY })

  function feel(v: FsView, now: number) {
    for (const e of matchEvents(seen, v)) {
      const fx = JUICE[e.kind]
      const color = e.kind === 'post' ? C.line : e.by === mySide ? C.mine : C.rival
      juice.add({ ...fx, burst: { ...worldToScreen(e.at, mySide), color, count: fx.particles } }, now)
    }
    seen = v
  }

  function drawSparks(now: number) {
    sparks!.clear()
    for (const p of juice.particles(now)) sparks!.fillStyle(p.color, p.alpha).fillCircle(p.x, p.y, p.r)
  }

  function paint(v: FsView) {
    if (!ground || !scene) return
    const now = performance.now()
    drawnAt = now
    const w = v.world
    feel(v, now)
    // Micropausa: se queda el fotograma anterior (la partida sigue por debajo).
    if (juice.frozen(now)) {
      view.nudge(scene, juice.offset(now))
      drawSparks(now)
      drawGoalText(v, now)
      return
    }
    const l = sceneLayout(v, mySide)
    // La cámara mira hacia la portería que ataco, o hacia la mía si el balón lo lleva el rival.
    const toward = w.owner === rival ? myGoal : rivalGoal
    const me = l.players.mine
    const cam = view.follow(scene, {
      me,
      ball: l.ball,
      toward: { x: toward.x, y: SCREEN_H / 2 },
      goal: rivalGoal,
      bodies: [bodyBox(me), { x0: l.ball.x - BALL_R, y0: l.ball.y - BALL_R, x1: l.ball.x + BALL_R, y1: l.ball.y + BALL_R }],
      others: [bodyBox(l.players.rival), bodyBox(l.keepers.mine), bodyBox(l.keepers.rival)],
    })
    view.nudge(scene, juice.offset(now))
    // El rótulo del gol, siempre en lo que se está viendo.
    goalText?.setPosition(MX + cam.x, MT + cam.y - 60)
    ground.clear()
    overlay!.clear()
    drawFootRing(ground, l.keepers.mine, C.mine)
    drawFootRing(ground, l.keepers.rival, C.rival)
    placeBody('kMine', l.keepers.mine, now)
    placeBody('kRival', l.keepers.rival, now)
    drawPlayer('rival', w.players[rival], l.players.rival, now, w.owner === rival, null)
    drawPlayer('mine', w.players[mySide], l.players.mine, now, w.owner === mySide, v.aim, v.aimDir)
    drawCooldown(w.players[mySide], l.players.mine)
    drawTrail(v, l.ball)
    drawBall(l.ball)
    drawSparks(now)
    drawGoalText(v, now)
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    ...view.config(),
    backgroundColor: '#1d6fa5',
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.NONE },
    scene: {
      create(this: PhaserNS.Scene) {
        scene = this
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
          for (const frame of FRAMES) this.textures.addCanvas(texKey(id, frame), avatarCanvas(avatar, { gloves: keeper, pose: POSES[frame] }))
          bodies[id] = this.add.image(-1000, -1000, texKey(id, 'stand')).setOrigin(0.5, FEET).setDisplaySize(BOX, BOX)
        }
        marks.mine = layer(0)
        marks.rival = layer(0)
        ballG = layer(0)
        overlay = layer(5000)
        sparks = layer(5500)
        goalText = this.add
          .text(MX + SCREEN_W / 2, MT + SCREEN_H * 0.4, '¡GOL!', {
            fontFamily: '"Casa Rótulo", sans-serif',
            fontSize: '110px',
            color: GOAL_T_COLORS.mine,
            stroke: '#000000',
            strokeThickness: 10,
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
    camera: view.camera,
    destroy() {
      view.destroy()
      scene = null
      pitchG = ground = ballG = overlay = sparks = null
      seen = null
      goalText = null
      ballImg = null
      ballTrail.length = 0
      pending = null
      game.destroy(true)
    },
  }
}
