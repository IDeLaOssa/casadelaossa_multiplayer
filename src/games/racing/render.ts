/**
 * Capa de dibujo de las carreras con Phaser. Solo pinta el `RcView` que le pasa el
 * controlador: no simula ni lee la entrada. Se carga de forma diferida (index.ts) y recibe el
 * espacio de nombres de Phaser ya importado.
 *
 * El circuito se dibuja una vez en una textura grande (track-art.ts). Cada fotograma: marcas
 * de derrape (se desvanecen), coches como rectángulos redondeados (yo amarillo, el rival rojo)
 * con el avatar pequeño encima, y la cámara de `cameraFor` (sin giro), suavizada. El minimapa,
 * el HUD y los avisos son DOM (index.ts).
 */
import type * as PhaserNS from 'phaser'
import type { Avatar } from '../../core/types'
import { avatarCanvas, defaultAvatar, type Team } from '../court/avatars'
import { cameraFor, type Camera } from './camera'
import type { Car } from './car'
import type { RcView } from './controller'
import type { Track } from './track'
import { drawTrackArt, PALETTES } from './track-art'

export { cameraFor }
type PhaserLib = typeof PhaserNS
type G = PhaserNS.GameObjects.Graphics
type Img = PhaserNS.GameObjects.Image

export const CAR_COLORS = { mine: 0xfacc15, rival: 0xef4444 } as const
const CAR_DARK = { mine: 0xa16207, rival: 0x991b1b } as const
export const SKID_COLOR = 0x1b1b1b

/** Medidas del coche (u): choca como un círculo de radio 14. */
const CAR_L = 36
const CAR_W = 20
/** Diámetro del avatar sobre el coche (u). */
const BADGE_U = 24
/** Las marcas se ven a partir de este derrape y duran tanto (ms). */
const SKID_MIN = 0.5
const SKID_LIFE_MS = 2500
const SKID_MAX = 500
/** Suavizado de la cámara (1/s): cuanto más alto, más pegada al objetivo. */
const CAM_RATE = 6

type Mark = { x1: number; y1: number; x2: number; y2: number; t: number }
type Wheels = { l: { x: number; y: number }; r: { x: number; y: number } }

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
  let carsG: G | null = null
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
    if (list.length > SKID_MAX) list.splice(0, list.length - SKID_MAX)
  }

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
          g.lineStyle(5, SKID_COLOR, 0.42 * a)
        }
        g.lineBetween(m.x1, m.y1, m.x2, m.y2)
      }
    }
  }

  function drawCar(g: G, team: Team, c: Car) {
    g.save().translateCanvas(c.x, c.y).rotateCanvas(c.angle)
    // Sombra, ruedas, carrocería, alerón, cabina y faros (el morro apunta a +x).
    g.fillStyle(0x000000, 0.3).fillRoundedRect(-CAR_L / 2 + 3, -CAR_W / 2 + 3, CAR_L, CAR_W, 6)
    g.fillStyle(0x15171b, 1)
    for (const wx of [-CAR_L * 0.32, CAR_L * 0.3]) {
      g.fillRect(wx - 5, -CAR_W / 2 - 2, 10, 5)
      g.fillRect(wx - 5, CAR_W / 2 - 3, 10, 5)
    }
    g.fillStyle(CAR_COLORS[team], 1).fillRoundedRect(-CAR_L / 2, -CAR_W / 2, CAR_L, CAR_W, 6)
    g.fillStyle(CAR_DARK[team], 1).fillRect(-CAR_L / 2 - 2, -CAR_W / 2 + 1, 5, CAR_W - 2)
    g.fillStyle(0x1f2937, 0.85).fillRoundedRect(-CAR_L * 0.12, -CAR_W / 2 + 3, CAR_L * 0.36, CAR_W - 6, 4)
    g.fillStyle(0xfff7cc, 1)
    g.fillRect(CAR_L / 2 - 3, -CAR_W / 2 + 2, 3, 4)
    g.fillRect(CAR_L / 2 - 3, CAR_W / 2 - 6, 3, 4)
    g.restore()
  }

  function placeCamera(v: RcView, now: number) {
    if (!scene) return
    const main = scene.cameras.main
    const w = main.width / dpr
    const h = main.height / dpr
    const target = cameraFor(v, w, h)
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
    if (!scene || !carsG || !skidG) return
    const now = performance.now()
    const rivals = v.rivals.map((r) => r.car)
    if (rivals[0]) trackSkid('rival', rivals[0], now)
    trackSkid('mine', v.me.car, now)
    drawSkids(skidG, now)
    carsG.clear()
    for (const c of rivals) drawCar(carsG, 'rival', c)
    drawCar(carsG, 'mine', v.me.car)
    // El avatar va sobre el coche, sin girar (se lee siempre derecho).
    badges.mine?.setPosition(v.me.car.x, v.me.car.y)
    if (rivals[0]) badges.rival?.setPosition(rivals[0].x, rivals[0].y).setVisible(true)
    else badges.rival?.setVisible(false)
    placeCamera(v, now)
    lastAt = now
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
        carsG = this.add.graphics().setDepth(10)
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
      skidG = carsG = null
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
