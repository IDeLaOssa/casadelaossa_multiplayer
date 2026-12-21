import { describe, expect, it } from 'vitest'
import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  KEEPER_MIN_EXIT,
  KEEPER_R,
  PLAYER_R,
  TICK_HZ,
} from '../../../src/games/futsal/config'
import {
  KEEPER_LEVELS,
  KEEPER_RANGE,
  keeperTarget,
  stepKeeper,
} from '../../../src/games/futsal/keeper'
import {
  type KeeperLevel,
  type PlayerInput,
  type Side,
  type World,
  initialWorld,
  keeperY,
  step,
} from '../../../src/games/futsal/physics'

const DT = 1 / TICK_HZ
const idle: PlayerInput = { mx: 0, my: 0, shoot: false, dribble: 0, steal: 0, aim: null }
const idles = { host: idle, guest: idle }
const CX = FIELD_W / 2

/** Mundo en juego (sin pausa), jugadores apartados en las esquinas. */
function live(level: KeeperLevel = 'normal'): World {
  const w = initialWorld(level)
  w.pauseMs = 0
  w.players.host.x = PLAYER_R
  w.players.host.y = FIELD_H - PLAYER_R
  w.players.guest.x = FIELD_W - PLAYER_R
  w.players.guest.y = PLAYER_R
  return w
}

function run(w: World, ticks: number, inputs = idles) {
  let goal: Side | null = null
  for (let i = 0; i < ticks && !goal && !w.over; i++) {
    const r = step(w, inputs, DT)
    w = r.world
    goal = r.goal
  }
  return { w, goal }
}

/** Tiro de prueba desde el centro hacia la portería del anfitrión (abajo), apuntando a `aimX`. */
function shotAt(level: KeeperLevel, aimX: number, keeperX: number) {
  const w = live(level)
  w.keepers.host.x = keeperX
  const flight = (FIELD_H - 500) / 1100 // s hasta la línea de gol, sin contar la fricción
  w.ball = { x: CX, y: 500, vx: ((aimX - CX) / flight) * 0.9, vy: 1100 }
  return run(w, 240)
}

/**
 * Tiro desde (CX, y0) a `speed` u/s hacia la portería del anfitrión (portero en el centro),
 * apuntando a `aimX` en la línea de gol; el balón estaba parado antes del tiro.
 */
function lineShot(level: KeeperLevel, y0: number, speed: number, aimX: number) {
  const w = live(level)
  const t = (FIELD_H - y0) / speed
  w.ball = { x: CX, y: y0, vx: (aimX - CX) / t, vy: speed }
  w.ballHist = Array.from({ length: 16 }, () => ({ x: CX, y: y0, vx: 0, vy: 0 }))
  return run(w, 300).goal
}

describe('los niveles se distinguen', () => {
  it('normal para un tiro cruzado que fácil encaja', () => {
    expect(lineShot('facil', 700, 800, 368)).toBe('guest')
    expect(lineShot('normal', 700, 800, 368)).toBeNull()
    expect(lineShot('dificil', 700, 800, 368)).toBeNull()
  })

  it('difícil para un tiro cruzado y potente que normal encaja', () => {
    expect(lineShot('normal', 700, 1100, 376)).toBe('guest')
    expect(lineShot('dificil', 700, 1100, 376)).toBeNull()
  })

  it('un tiro potente, colocado y de cerca todavía entra en difícil', () => {
    expect(lineShot('dificil', 800, 1100, 376)).toBe('guest')
  })
})

describe('niveles', () => {
  it('valores de los tres niveles', () => {
    expect(KEEPER_LEVELS.facil).toEqual({ speed: 160, reactMs: 250, errPx: 30, track: 0.3 })
    expect(KEEPER_LEVELS.normal).toEqual({ speed: 220, reactMs: 160, errPx: 16, track: 0.55 })
    expect(KEEPER_LEVELS.dificil).toEqual({ speed: 260, reactMs: 110, errPx: 10, track: 0.5 })
  })

  it('initialWorld guarda el nivel', () => {
    expect(initialWorld('dificil').keeperLevel).toBe('dificil')
    expect(initialWorld().keeperLevel).toBe('normal')
  })
})

describe('stepKeeper', () => {
  it('avanza hacia el objetivo a su velocidad máxima y no se pasa', () => {
    const k = stepKeeper({ x: CX, vx: 0 }, CX + 80, 230, 0.1)
    expect(k.x).toBeCloseTo(CX + 23, 6)
    expect(k.vx).toBeCloseTo(230, 6)
    const near = stepKeeper({ x: CX, vx: 0 }, CX + 1, 230, 0.1)
    expect(near.x).toBeCloseTo(CX + 1, 6)
  })

  it('nunca sale de su rango', () => {
    let k = { x: CX, vx: 0 }
    for (let i = 0; i < 120; i++) k = stepKeeper(k, -1000, 300, DT)
    expect(k.x).toBeCloseTo(CX - KEEPER_RANGE, 6)
    for (let i = 0; i < 240; i++) k = stepKeeper(k, 5000, 300, DT)
    expect(k.x).toBeCloseTo(CX + KEEPER_RANGE, 6)
  })
})

describe('keeperTarget', () => {
  it('si no hay tiro y el balón está lejos, se queda entre el centro y el balón (según `track`)', () => {
    const w = live('dificil')
    w.ball = { x: CX + 50, y: 300, vx: 0, vy: -100 } // el anfitrión defiende abajo
    w.ballHist = Array.from({ length: 16 }, () => ({ ...w.ball }))
    const t = keeperTarget(w, 'host', 'dificil')
    expect(Math.abs(t - (CX + 50 * KEEPER_LEVELS.dificil.track))).toBeLessThanOrEqual(KEEPER_LEVELS.dificil.errPx + 1e-9)
  })

  it('si no hay tiro y el balón está junto a su línea, sigue su x', () => {
    const w = live('dificil')
    w.ball = { x: CX + 50, y: keeperY('host'), vx: 0, vy: 0 }
    w.ballHist = Array.from({ length: 16 }, () => ({ ...w.ball }))
    const t = keeperTarget(w, 'host', 'dificil')
    expect(Math.abs(t - (CX + 50))).toBeLessThanOrEqual(KEEPER_LEVELS.dificil.errPx + 1e-9)
  })

  it('el balón llevado hacia su portería (sin chute) no se proyecta como un tiro', () => {
    const w = live('dificil')
    w.ball = { x: CX + 60, y: 600, vx: 0, vy: 240 } // conducción a velocidad de jugador
    w.ballHist = Array.from({ length: 16 }, () => ({ ...w.ball }))
    const t = keeperTarget(w, 'host', 'dificil')
    expect(t).toBeLessThan(CX + 60 * KEEPER_LEVELS.dificil.track + 1e-9)
  })

  it('si va hacia su portería, apunta a la proyección sobre su línea', () => {
    const w = live('dificil')
    const ky = keeperY('host')
    w.ball = { x: CX - 80, y: 500, vx: 160, vy: 800 } // llega a x = CX - 80 + 160 * (ky-500)/800
    w.ballHist = Array.from({ length: 16 }, () => ({ ...w.ball }))
    const proj = CX - 80 + (160 * (ky - 500)) / 800
    const t = keeperTarget(w, 'host', 'dificil')
    expect(Math.abs(t - proj)).toBeLessThanOrEqual(KEEPER_LEVELS.dificil.errPx + 1e-9)
  })

  it('el error es continuo al cruzar el centro', () => {
    const w = live('facil')
    w.ballHist = []
    w.ball = { x: CX - 0.01, y: 300, vx: 0, vy: 0 }
    const a = keeperTarget(w, 'host', 'facil')
    w.ball = { x: CX + 0.01, y: 300, vx: 0, vy: 0 }
    const b = keeperTarget(w, 'host', 'facil')
    expect(Math.abs(a - b)).toBeLessThan(0.1)
  })

  it('es determinista y está acotado al rango', () => {
    const w = live('facil')
    w.ball = { x: 5, y: 600, vx: -300, vy: 900 }
    w.ballHist = Array.from({ length: 16 }, () => ({ ...w.ball }))
    const a = keeperTarget(w, 'host', 'facil')
    const b = keeperTarget(w, 'host', 'facil')
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(CX - KEEPER_RANGE)
    expect(a).toBeLessThanOrEqual(CX + KEEPER_RANGE)
  })
})

describe('portero en el paso', () => {
  it('sigue un balón lento y lo bloquea', () => {
    const w = live('normal')
    w.ball = { x: CX + 60, y: 700, vx: 0, vy: 120 }
    const { w: out, goal } = run(w, 400)
    expect(goal).toBeNull()
    expect(out.ball.y).toBeLessThan(FIELD_H)
    expect(out.keepers.host.x).toBeGreaterThan(CX + 20)
  })

  it('nunca sale de su rango, aunque el balón esté lejos', () => {
    const w = live('dificil')
    w.ball = { x: 30, y: 800, vx: 0, vy: 0 }
    const { w: out } = run(w, 300)
    expect(out.keepers.host.x).toBeGreaterThanOrEqual(CX - KEEPER_RANGE - 1e-6)
    expect(out.keepers.host.x).toBeLessThanOrEqual(CX + KEEPER_RANGE + 1e-6)
  })

  it('el historial del balón no pasa de 16 entradas', () => {
    const { w } = run(live(), 100)
    expect(w.ballHist.length).toBeLessThanOrEqual(16)
    expect(w.ballHist.length).toBeGreaterThan(0)
  })

  it('un tiro a 1100 u/s al palo contrario entra en fácil y normal', () => {
    for (const level of ['facil', 'normal'] as const) {
      const { goal } = shotAt(level, CX + 90, CX - KEEPER_RANGE)
      expect(goal, level).toBe('guest')
    }
  })

  it('el mismo tiro centrado lo para en difícil', () => {
    const { goal, w } = shotAt('dificil', CX, CX)
    expect(goal).toBeNull()
    expect(w.ball.y).toBeLessThan(FIELD_H)
  })

  it('es determinista: dos ejecuciones dan el mismo mundo', () => {
    const a = shotAt('normal', CX + 40, CX)
    const b = shotAt('normal', CX + 40, CX)
    expect(a.w).toEqual(b.w)
  })
})

describe('el portero bloquea el balón llevado', () => {
  /** Jugador del anfitrión con el balón pegado a la boca, mirando hacia su propia portería. */
  function carrierFacingKeeper() {
    const w = live('normal')
    const ky = keeperY('host')
    w.keepers.host.x = CX
    w.players.host.x = CX
    w.players.host.y = ky - 150
    w.players.host.fx = 0
    w.players.host.fy = 1
    w.owner = 'host'
    w.ball = { x: CX, y: ky - 118, vx: 0, vy: 0 }
    w.players.guest.x = FIELD_W - PLAYER_R
    w.players.guest.y = PLAYER_R
    return w
  }

  it('si el balón llevado toca al portero, queda suelto, sale despedido y el jugador pierde la posesión', () => {
    let w = carrierFacingKeeper()
    const ky = keeperY('host')
    const down: PlayerInput = { ...idle, mx: 0, my: 1 }
    let lost = false
    for (let i = 0; i < 120 && !lost; i++) {
      w = step(w, { host: down, guest: idle }, DT).world
      if (w.owner !== 'host') lost = true
    }
    expect(lost).toBe(true)
    expect(w.owner).toBeNull()
    expect(w.noTouch.host).toBeGreaterThan(0)
    // el balón no está dentro del portero y sale hacia arriba al menos con la velocidad mínima
    const d = Math.hypot(w.ball.x - w.keepers.host.x, w.ball.y - ky)
    expect(d).toBeGreaterThanOrEqual(KEEPER_R + BALL_R - 1e-6)
    // (menos la fricción de un tick)
    expect(w.ball.vy).toBeLessThanOrEqual(-KEEPER_MIN_EXIT * 0.97)
  })

  it('el jugador choca con el portero como con un círculo y no lo atraviesa', () => {
    let w = carrierFacingKeeper()
    const ky = keeperY('host')
    const down: PlayerInput = { ...idle, mx: 0, my: 1 }
    for (let i = 0; i < 240; i++) {
      w = step(w, { host: down, guest: idle }, DT).world
      const p = w.players.host
      const k = w.keepers.host
      expect(Math.hypot(p.x - k.x, p.y - ky)).toBeGreaterThanOrEqual(PLAYER_R + KEEPER_R - 1e-6)
    }
  })

  it('el jugador sin balón tampoco atraviesa al portero', () => {
    const w = live('normal')
    const ky = keeperY('host')
    w.players.host.x = CX
    w.players.host.y = ky - 120
    w.ball = { x: 50, y: 300, vx: 0, vy: 0 }
    const down: PlayerInput = { ...idle, mx: 0, my: 1 }
    let cur = w
    for (let i = 0; i < 240; i++) {
      cur = step(cur, { host: down, guest: idle }, DT).world
      const p = cur.players.host
      expect(Math.hypot(p.x - cur.keepers.host.x, p.y - ky)).toBeGreaterThanOrEqual(
        PLAYER_R + KEEPER_R - 1e-6,
      )
    }
  })
})

/**
 * Juego con teclado: el anfitrión conduce el balón hacia arriba desde (px, D + 260) cargando el
 * chute y, al llegar a y = D, chuta recto o gira a 45° (8 direcciones) y chuta. Devuelve si es gol.
 */
function keyboardShot(level: KeeperLevel, px: number, D: number, diag: boolean, charge: number): boolean {
  const w = initialWorld(level)
  w.pauseMs = 0
  w.players.host = { ...w.players.host, x: px, y: D + 260, vx: 0, vy: -240, fx: 0, fy: -1 }
  w.players.guest = { ...w.players.guest, x: FIELD_W - PLAYER_R, y: FIELD_H - PLAYER_R }
  w.owner = 'host'
  w.ball = { x: px, y: D + 260 - 34, vx: 0, vy: -240 }
  let cur = w
  const chargeTicks = Math.round(charge * TICK_HZ)
  for (let t = 0; cur.players.host.y > D && t < 600; t++) {
    const left = ((cur.players.host.y - D) / 240) * TICK_HZ
    cur = step(cur, { host: { ...idle, my: -1, shoot: left <= chargeTicks }, guest: idle }, DT).world
    if (cur.owner !== 'host') return false
  }
  const d = Math.SQRT1_2
  if (diag) for (let i = 0; i < 6; i++) cur = step(cur, { host: { ...idle, mx: d, my: -d, shoot: true }, guest: idle }, DT).world
  cur = step(cur, { host: { ...idle, mx: diag ? d : 0, my: diag ? -d : -1 }, guest: idle }, DT).world
  for (let i = 0; i < 180; i++) {
    const r = step(cur, idles, DT)
    if (r.goal) return r.goal === 'host'
    cur = r.world
    if (cur.owner) return false
  }
  return false
}

function goalsWithKeyboard(level: KeeperLevel, diag: boolean): number {
  let goals = 0
  for (const D of [150, 250, 350])
    for (const px of [150, 200, 230, 260, 300, 340, 370, 400, 450])
      for (const charge of [0.6, 1]) if (keyboardShot(level, px, D, diag, charge)) goals++
  return goals
}

describe('jugando con teclado', () => {
  it('fácil deja entrar tiros rectos colocados; difícil para más que normal y normal más que fácil', () => {
    const straight = { facil: goalsWithKeyboard('facil', false), normal: goalsWithKeyboard('normal', false), dificil: goalsWithKeyboard('dificil', false) }
    const total = {
      facil: straight.facil + goalsWithKeyboard('facil', true),
      normal: straight.normal + goalsWithKeyboard('normal', true),
      dificil: straight.dificil + goalsWithKeyboard('dificil', true),
    }
    // Recto y a 40–70 u del centro, desde cualquier distancia, entra en fácil.
    expect(straight.facil).toBeGreaterThanOrEqual(18)
    expect(keyboardShot('facil', 230, 350, false, 1)).toBe(true)
    expect(keyboardShot('facil', 370, 250, false, 0.6)).toBe(true)
    // Un tiro recto al centro, a cualquier nivel, lo para.
    for (const lvl of ['facil', 'normal', 'dificil'] as const) expect(keyboardShot(lvl, 300, 250, false, 1)).toBe(false)
    expect(straight.normal).toBeGreaterThan(0)
    expect(total.facil).toBeGreaterThan(total.normal)
    expect(total.normal).toBeGreaterThan(total.dificil)
    expect(total.dificil).toBeGreaterThan(0)
  })
})
