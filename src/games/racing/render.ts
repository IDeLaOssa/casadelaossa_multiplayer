/**
 * Capa de dibujo de las carreras con Phaser. Solo pinta el `RcView` que le pasa el
 * controlador: no simula ni lee la entrada. Se carga de forma diferida (index.ts) y recibe el
 * espacio de nombres de Phaser ya importado.
 *
 * El circuito se dibuja una vez en una textura grande (track-art.ts). Cada fotograma: marcas
 * de derrape (se desvanecen), coches como sprites (yo amarillo, el rival rojo; el dibujo depende
 * del circuito: F1, rally o rally de invierno) con el avatar pequeño encima, y la cámara de `cameraFor` (sin giro), suavizada. El minimapa,
 * el HUD y los avisos son DOM (index.ts).
 */
import type * as PhaserNS from 'phaser'
import type { Avatar } from '../../core/types'
import { prefersReducedMotion } from '../../ui/motion'
import { avatarCanvas, defaultAvatar, type Team } from '../court/avatars'
import { cameraFor, type Camera } from './camera'
import { CAR_ART_H, CAR_ART_W, carCanvas } from './car-art'
import type { Car } from './car'
import type { RcView } from './controller'
import { formatGap } from './race'
import { project, surfaceAt, type Surface, type Track } from './track'
import { drawTrackArt, PALETTES } from './track-art'

export { cameraFor }
type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image

export const CAR_COLORS = { mine: 0xfacc15, rival: 0xef4444 } as const
export const CAR_DARK = { mine: 0xa16207, rival: 0x991b1b } as const
export const SKID_COLOR = 0x1b1b1b

/** Medidas del coche (u): choca como un círculo de radio 14. */
const CAR_L = 36
const CAR_W = 20
/** Diámetro del avatar sobre el coche (u). */
const BADGE_U = 16
/** Marcas de derrape: grosor y opacidad. En nieve se ven más, que el gris sobre blanco se pierde. */
export const SKID_STYLE: Record<'default' | 'snow', { width: number; alpha: number }> = {
  default: { width: 5, alpha: 0.42 },
  snow: { width: 6, alpha: 0.62 },
}
/** Anchura (px) de las texturas de coche: cerca de su tamaño en pantalla, para que no brillen al reducirlas. */
const CAR_TEX_PX = 128
/** Las marcas se ven a partir de este derrape y duran tanto (ms). */
const SKID_MIN = 0.5
const SKID_LIFE_MS = 2500
const SKID_MAX = 500
/** Suavizado de la cámara (1/s): cuanto más alto, más pegada al objetivo. */
const CAM_RATE = 6

/** Partículas de las ruedas traseras: tope vivas por coche, duración (ms) y color según el suelo. */
export const PARTICLE_MAX = 60
const PARTICLE_LIFE_MS = 500
export const PARTICLE_COLORS: Record<Surface, number> = {
  asphalt: 0xd1d5db,
  dirt: 0x8b5a2b,
  grass: 0x8b5a2b,
  snow: 0xffffff,
  ice: 0xffffff,
}
/** Margen (px) de la flecha al borde de la vista. */
const ARROW_MARGIN = 30

type Particle = { x: number; y: number; vx: number; vy: number; t: number; color: number }
type Mark = { x1: number; y1: number; x2: number; y2: number; t: number }
type Wheels = { l: { x: number; y: number }; r: { x: number; y: number } }

/**
 * Flecha en el borde de la vista hacia `target` cuando no se ve; null si está dentro. `cam` es el
 * centro de la vista en el mundo y su zoom (px por unidad); devuelve la posición en px de la vista
 * (origen arriba a la izquierda) y el ángulo hacia el objetivo (rad, y hacia abajo).
 */
export function offscreenArrow(
  cam: { x: number; y: number; zoom: number },
  viewW: number,
  viewH: number,
  target: { x: number; y: number },
): { x: number; y: number; angle: number } | null {
  const sx = (target.x - cam.x) * cam.zoom
  const sy = (target.y - cam.y) * cam.zoom
  if (Math.abs(sx) <= viewW / 2 && Math.abs(sy) <= viewH / 2) return null
  const hw = Math.max(1, viewW / 2 - ARROW_MARGIN)
  const hh = Math.max(1, viewH / 2 - ARROW_MARGIN)
  // Se recorta el rayo desde el centro hasta el rectángulo con margen.
  const k = Math.min(hw / (Math.abs(sx) || 1e-9), hh / (Math.abs(sy) || 1e-9))
  return { x: viewW / 2 + sx * k, y: viewH / 2 + sy * k, angle: Math.atan2(sy, sx) }
}

export type Box = { x0: number; y0: number; x1: number; y1: number }
/** Medio tamaño (px) de la flecha con su texto, para que no pise otras cajas. */
const ARROW_HALF = { w: 30, h: 26 }

/**
 * Aparta el punto de la flecha de las cajas del HUD y del minimapa: elige el sitio libre más
 * cercano (dentro de la vista con margen) tocando solo un eje. Sin sitio libre, se queda donde está.
 */
export function avoidBoxes(pos: { x: number; y: number }, boxes: Box[], viewW: number, viewH: number): { x: number; y: number } {
  const { w, h } = ARROW_HALF
  const hits = (x: number, y: number) => boxes.some((b) => x + w > b.x0 && x - w < b.x1 && y + h > b.y0 && y - h < b.y1)
  if (!hits(pos.x, pos.y)) return pos
  const cands: { x: number; y: number }[] = []
  for (const b of boxes) {
    cands.push({ x: b.x0 - w, y: pos.y }, { x: b.x1 + w, y: pos.y }, { x: pos.x, y: b.y0 - h }, { x: pos.x, y: b.y1 + h })
  }
  const ok = cands
    .filter((c) => c.x >= w && c.x <= viewW - w && c.y >= h && c.y <= viewH - h && !hits(c.x, c.y))
    .sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y))
  return ok[0] ?? pos
}

export type RaceRenderer = { draw(v: RcView): void; destroy(): void }

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0')

/** Insignia redonda con la cabeza del avatar y un aro del color del coche. */
function avatarBadge(avatar: Avatar, team: Team, px = 96): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = px
  canvas.height = px
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const r = px / 2
  ctx.beginPath()
  ctx.arc(r, r, r - 2, 0, Math.PI * 2)
  ctx.fillStyle = '#f4f1e8'
  ctx.fill()
  ctx.save()
  ctx.clip()
  // Cabeza y hombros: la parte de arriba de la caja 100 × 100 del avatar.
  const full = avatarCanvas(avatar, { px: px * 2 })
  ctx.drawImage(full, px * 0.36, px * 0.04, px * 1.28, px * 1.28, 0, 0, px, px)
  ctx.restore()
  ctx.lineWidth = px * 0.09
  ctx.strokeStyle = hex(CAR_COLORS[team])
  ctx.beginPath()
  ctx.arc(r, r, r - ctx.lineWidth / 2, 0, Math.PI * 2)
  ctx.stroke()
  return canvas
}

/** Ruedas traseras de un coche en el mundo (de ahí salen las marcas). */
function rearWheels(c: Car): Wheels {
  const ca = Math.cos(c.angle)
  const sa = Math.sin(c.angle)
  const bx = c.x - ca * CAR_L * 0.32
  const by = c.y - sa * CAR_L * 0.32
  const k = CAR_W * 0.38
  return { l: { x: bx + sa * k, y: by - ca * k }, r: { x: bx - sa * k, y: by + ca * k } }
}

/**
 * `onReady` se llama una vez, cuando la escena ya ha creado su lienzo y el circuito está
 * dibujado. `avatars`: el mío y el del rival (null = el de por defecto de su color).
 */
export function createRaceRenderer(
  Phaser: PhaserLib,
  parent: HTMLElement,
  track: Track,
  onReady?: () => void,
  avatars: Record<Team, Avatar | null> = { mine: null, rival: null },
): RaceRenderer {
  // El lienzo va a la densidad de la pantalla (hasta 2×) y se ve al tamaño CSS del contenedor.
  const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
  const cssW = () => Math.max(1, parent.clientWidth || 800)
  const cssH = () => Math.max(1, parent.clientHeight || 500)
  let scene: PhaserNS.Scene | null = null
  let skidG: G | null = null
  /** Sprites de los coches: el mío y los rivales (se crean al hacer falta, una vez). */
  let mineCar: Img | null = null
  const rivalCars: Img[] = []
  let partG: G | null = null
  const reduced = prefersReducedMotion()
  /** Anillos fijos de partículas por coche: al llenarse se reutiliza la más antigua. */
  const parts: Record<Team, Particle[]> = { mine: [], rival: [] }
  /** Último segmento de cada coche, para que buscar el suelo del polvo no recorra toda la pista. */
  const dustHint: Partial<Record<Team, number>> = {}
  const partNext: Record<Team, number> = { mine: 0, rival: 0 }
  let arrowEl: HTMLElement | null = null
  let arrowGap: HTMLElement | null = null
  const badges: Partial<Record<Team, Img>> = {}
  const marks: Record<Team, Mark[]> = { mine: [], rival: [] }
  const prevWheels: Record<Team, Wheels | null> = { mine: null, rival: null }
  let cam: (Camera & { ox: number; oy: number }) | null = null
  let lastAt = 0
  let pending: RcView | null = null
  /**
   * Lienzo 2D del circuito (hasta 4000 px de lado, decenas de MB). Phaser lo necesita mientras
   * vive el juego: con el renderizador Canvas lo pinta en cada fotograma y con WebGL lo vuelve a
   * subir si se pierde y recupera el contexto. Se suelta en destroy(): Safari en iOS tiene un
   * presupuesto de memoria de lienzos por página y libera tarde los que solo esperan al GC.
   */
  let trackCanvas: HTMLCanvasElement | null = null

  function trackSkid(team: Team, c: Car, now: number) {
    const w = rearWheels(c)
    const prev = prevWheels[team]
    prevWheels[team] = w
    if (!prev || c.skid <= SKID_MIN) return
    // Un salto grande (interpolación, recarga) no es una marca.
    if (Math.hypot(w.l.x - prev.l.x, w.l.y - prev.l.y) > 60) return
    const list = marks[team]
    list.push({ x1: prev.l.x, y1: prev.l.y, x2: w.l.x, y2: w.l.y, t: now })
    list.push({ x1: prev.r.x, y1: prev.r.y, x2: w.r.x, y2: w.r.y, t: now })
    emitDust(team, c, w, now)
    if (list.length > SKID_MAX) list.splice(0, list.length - SKID_MAX)
  }

  function emitDust(team: Team, c: Car, w: Wheels, now: number) {
    if (reduced) return
    const i = project(track, c, dustHint[team]).i
    dustHint[team] = i
    const color = PARTICLE_COLORS[surfaceAt(track, c, i)]
    const ring = parts[team]
    // Salen hacia atrás y un poco de lado, con algo de dispersión.
    const back = -Math.cos(c.angle)
    const backY = -Math.sin(c.angle)
    for (const wh of [w.l, w.r]) {
      const side = (Math.random() - 0.5) * 50
      const p: Particle = { x: wh.x, y: wh.y, vx: back * 40 - backY * side, vy: backY * 40 + back * side, t: now, color }
      if (ring.length < PARTICLE_MAX) ring.push(p)
      else {
        ring[partNext[team]] = p
        partNext[team] = (partNext[team] + 1) % PARTICLE_MAX
      }
    }
  }

  function drawDust(g: G, now: number) {
    g.clear()
    for (const team of ['mine', 'rival'] as const) {
      for (const p of parts[team]) {
        const age = now - p.t
        if (age < 0 || age >= PARTICLE_LIFE_MS) continue
        const f = age / PARTICLE_LIFE_MS
        const sec = age / 1000
        g.fillStyle(p.color, 0.55 * (1 - f)).fillCircle(p.x + p.vx * sec, p.y + p.vy * sec, 3 + 6 * f)
      }
    }
  }

  const skidStyle = track.base === 'snow' ? SKID_STYLE.snow : SKID_STYLE.default

  function drawSkids(g: G, now: number) {
    g.clear()
    for (const team of ['mine', 'rival'] as const) {
      const list = marks[team]
      while (list.length && now - list[0]!.t > SKID_LIFE_MS) list.shift()
      // Por tandas de opacidad: menos cambios de estilo.
      let alpha = -1
      for (const m of list) {
        const a = Math.round((1 - (now - m.t) / SKID_LIFE_MS) * 8) / 8
        if (a <= 0) continue
        if (a !== alpha) {
          alpha = a
          g.lineStyle(skidStyle.width, SKID_COLOR, skidStyle.alpha * a)
        }
        g.lineBetween(m.x1, m.y1, m.x2, m.y2)
      }
    }
  }

  function placeCar(img: Img, c: Car) {
    img.setPosition(c.x, c.y).setRotation(c.angle)
  }

  function rivalSprite(i: number): Img | null {
    if (!scene) return null
    return (rivalCars[i] ??= newCarSprite(scene, 'rival'))
  }

  function newCarSprite(sc: PhaserNS.Scene, team: Team): Img {
    return sc.add.image(-10000, -10000, carTexture(sc, team)).setDisplaySize(CAR_ART_W, CAR_ART_H).setDepth(10)
  }

  /** Una textura por equipo y estilo de circuito: se crea la primera vez y se reutiliza. */
  function carTexture(sc: PhaserNS.Scene, team: Team): string {
    const key = `rc-car-${team}-${track.car}`
    if (!sc.textures.exists(key)) sc.textures.addCanvas(key, carCanvas(track.car, CAR_COLORS[team], CAR_DARK[team], CAR_TEX_PX))
    return key
  }

  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  function placeCamera(v: RcView, now: number) {
    if (!scene) return
    const main = scene.cameras.main
    const w = main.width / dpr
    const h = main.height / dpr
    const target = cameraFor(v, w, h, touch)
    const car = v.me.car
    const tox = target.x - car.x
    const toy = target.y - car.y
    if (!cam) cam = { ...target, ox: tox, oy: toy }
    else {
      // El desplazamiento respecto al coche y el zoom se suavizan; el coche nunca se queda atrás.
      const k = 1 - Math.exp((-CAM_RATE * Math.min(100, now - lastAt)) / 1000)
      cam.ox += (tox - cam.ox) * k
      cam.oy += (toy - cam.oy) * k
      cam.zoom += (target.zoom - cam.zoom) * k
    }
    cam.x = car.x + cam.ox
    cam.y = car.y + cam.oy
    main.setZoom(cam.zoom * dpr)
    main.centerOn(cam.x, cam.y)
  }

  function paint(v: RcView) {
    if (!scene || !mineCar || !skidG || !partG) return
    const now = performance.now()
    const rivals = v.rivals.map((r) => r.car)
    if (rivals[0]) trackSkid('rival', rivals[0], now)
    trackSkid('mine', v.me.car, now)
    drawSkids(skidG, now)
    rivals.forEach((c, i) => {
      const img = rivalSprite(i)
      if (img) placeCar(img, c)
    })
    rivalCars.forEach((sprite, i) => sprite.setVisible(i < rivals.length))
    placeCar(mineCar!, v.me.car)
    // El avatar va sobre el coche, sin girar (se lee siempre derecho).
    badges.mine?.setPosition(v.me.car.x, v.me.car.y)
    if (rivals[0]) badges.rival?.setPosition(rivals[0].x, rivals[0].y).setVisible(true)
    else badges.rival?.setVisible(false)
    placeCamera(v, now)
    lastAt = now
    drawDust(partG, now)
    updateArrow(v)
  }

  /** Cajas del HUD y del minimapa (hermanos del escenario) en px del escenario.
   *  Se cachean 500 ms para no forzar un reflow en cada fotograma. */
  let boxCache: { at: number; boxes: Box[] } | null = null
  function overlayBoxes(): Box[] {
    const t = performance.now()
    if (boxCache && t - boxCache.at < 500) return boxCache.boxes
    boxCache = { at: t, boxes: measureBoxes() }
    return boxCache.boxes
  }
  function measureBoxes(): Box[] {
    const stage = parent.getBoundingClientRect()
    const out: Box[] = []
    for (const e of parent.parentElement?.querySelectorAll<HTMLElement>('.rc-hud, .rc-minimap') ?? []) {
      const r = e.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      out.push({ x0: r.left - stage.left, y0: r.top - stage.top, x1: r.right - stage.left, y1: r.bottom - stage.top })
    }
    return out
  }

  /** Flecha DOM al borde hacia el rival fuera de la vista, con la diferencia de tiempo. */
  function updateArrow(v: RcView) {
    if (!arrowEl || !arrowGap || !cam) return
    const rival = v.rivals[0]
    const live = v.phase === 'racing' || v.phase === 'finished'
    const a = rival && live ? offscreenArrow(cam, cssW(), cssH(), rival.car) : null
    arrowEl.hidden = a === null
    if (!a) return
    const pos = avoidBoxes(a, overlayBoxes(), cssW(), cssH())
    arrowEl.style.left = `${pos.x.toFixed(1)}px`
    arrowEl.style.top = `${pos.y.toFixed(1)}px`
    arrowEl.style.setProperty('--rc-arrow-angle', `${a.angle}rad`)
    const text = v.gapMs === null ? '' : formatGap(v.gapMs)
    if (arrowGap.textContent !== text) arrowGap.textContent = text
  }

  const bg = PALETTES[track.theme].bg
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: cssW() * dpr,
    height: cssH() * dpr,
    zoom: 1 / dpr,
    backgroundColor: bg,
    banner: false,
    audio: { noAudio: true },
    // La entrada la lee el InputSource de la partida, no Phaser.
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    scale: { mode: Phaser.Scale.NONE },
    scene: {
      create(this: PhaserNS.Scene) {
        scene = this
        const art = drawTrackArt(track)
        trackCanvas = art.canvas
        this.textures.addCanvas('rc-track', art.canvas)
        this.add.image(art.x0, art.y0, 'rc-track').setOrigin(0, 0).setScale(1 / art.scale).setDepth(0)
        skidG = this.add.graphics().setDepth(1)
        partG = this.add.graphics().setDepth(2)
        mineCar = newCarSprite(this, 'mine')
        rivalSprite(0)
        arrowEl = document.createElement('div')
        arrowEl.className = 'rc-arrow'
        arrowEl.hidden = true
        arrowEl.setAttribute('aria-hidden', 'true')
        const tip = document.createElement('span')
        tip.className = 'rc-arrow-tip'
        arrowGap = document.createElement('span')
        arrowGap.className = 'rc-arrow-gap'
        arrowEl.append(tip, arrowGap)
        parent.append(arrowEl)
        for (const team of ['mine', 'rival'] as const) {
          const key = `rc-avatar-${team}`
          this.textures.addCanvas(key, avatarBadge(avatars[team] ?? defaultAvatar(team), team))
          badges[team] = this.add.image(-10000, -10000, key).setDisplaySize(BADGE_U, BADGE_U).setDepth(team === 'mine' ? 21 : 20)
        }
        this.cameras.main.setBackgroundColor(bg)
        if (pending) paint(pending)
        onReady?.()
      },
    },
  })

  // El contenedor cambia de tamaño (giro del móvil, ventana): el lienzo lo sigue.
  let ro: ResizeObserver | null = null
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      game.scale?.resize(cssW() * dpr, cssH() * dpr)
      if (pending) paint(pending)
    })
    ro.observe(parent)
  }

  return {
    draw(v) {
      pending = v
      paint(v)
    },
    destroy() {
      ro?.disconnect()
      scene = null
      skidG = partG = mineCar = null
      rivalCars.length = 0
      arrowEl?.remove()
      arrowEl = arrowGap = null
      pending = null
      game.destroy(true)
      // Phaser destruye el juego al empezar el siguiente fotograma, sin volver a dibujar.
      if (trackCanvas) {
        trackCanvas.width = 0
        trackCanvas.height = 0
        trackCanvas = null
      }
    },
  }
}
