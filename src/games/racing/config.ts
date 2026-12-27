// Constantes de las carreras 1v1, en unidades del mundo (y crece hacia abajo).

export const TICK_HZ = 60
export const SUBSTEPS = 4

/** Vueltas de la carrera. */
export const LAPS = 3
/** Fracción de la vuelta que hay que haber recorrido para que cruzar la meta cuente. */
export const LAP_MIN_FRACTION = 0.9
/** Si el segundo no llega tanto después del primero, gana el primero. */
export const FINISH_GRACE_MS = 30_000
export const COUNTDOWN_MS = 3000
/** Sin oír al rival este tiempo (ms) en plena carrera, se avisa «Esperando al rival…» (la carrera no se para). Igual que en el fútbol. */
export const SILENCE_MS = 3000

// Coche. Las velocidades de MAX_SPEED/OFF_MAX_SPEED hacen que atajar nunca compense.
export const MAX_SPEED = 600 // u/s sobre pista
export const OFF_MAX_SPEED = 200 // u/s fuera de pista (hierba/arena)
export const CAR_RADIUS = 14 // el coche choca como un círculo
export const ACCEL = 380 // u/s² acelerando
export const BRAKE = 700 // u/s² frenando (throttle −1 con el coche avanzando)
export const REVERSE_MAX = 220 // u/s marcha atrás
export const COAST_DECEL = 90 // u/s² sin acelerar
export const OFF_DECEL = 4 // 1/s: cuánto frena la hierba por encima de OFF_MAX_SPEED
export const STEER_RATE = 2.6 // rad/s de giro a tope con el coche rápido
export const STEER_SPEED_REF = 120 // u/s a partir de los cuales gira a pleno (parado no gira)
export const STEER_HIGH_SPEED_LOSS = 0.35 // giro que se pierde a MAX_SPEED
/** Agarre lateral (1/s: velocidad con la que se anula el deslizamiento) por suelo. */
export const GRIP: Record<'asphalt' | 'dirt' | 'snow' | 'ice' | 'grass', number> = {
  asphalt: 9,
  dirt: 4.5,
  snow: 2.6,
  ice: 0.7,
  grass: 3,
}
export const HANDBRAKE_GRIP = 0.25 // fracción del agarre que queda con freno de mano
export const HANDBRAKE_BRAKE = 1.1 // 1/s: freno de mano frena un poco
export const HANDBRAKE_STEER = 1.5 // el giro aumenta con el freno de mano
export const HANDBRAKE_RECOVERY_S = 0.4 // el agarre vuelve en ~400 ms al soltar
export const WALL_BOUNCE = 0.2 // rebote contra muros
export const WALL_SCRUB = 0.85 // fracción de velocidad tangencial que se conserva al rozar
/** Choque entre coches: cambio máximo de velocidad y separación máxima por llamada. */
export const BUMP_MAX = 120
export const BUMP_SEP_MAX = 6

/**
 * Vueltas de la carrera. Es `LAPS`, salvo en modo emuladores, donde la e2e puede
 * cambiarlas con `localStorage['rc-laps']` (entero de 1 a 5).
 */
export function raceLaps(): number {
  if (import.meta.env.VITE_USE_EMULATORS !== 'true') return LAPS
  try {
    const raw = localStorage.getItem('rc-laps')
    const n = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0
    return n >= 1 && n <= 5 ? n : LAPS
  } catch {
    return LAPS
  }
}

/** Paso (u) de la traza de progreso con la que se calculan las diferencias en segundos. */
export const TRACE_STEP = 50

// Turbo por derrape: con el freno de mano, deslizando y deprisa, se acumula carga; al soltarlo, turbo.
export const DRIFT_MIN_SLIP = (12 * Math.PI) / 180 // ángulo entre la velocidad y el morro (rad)
export const DRIFT_MIN_SPEED = 220 // u/s
export const DRIFT_FILL_S = 1.0 // s de derrape para llenar la carga (0..1)
export const BOOST_MIN_CHARGE = 0.35
export const BOOST_MIN_S = 0.5 // turbo con la carga mínima…
export const BOOST_MAX_S = 1.1 // …y con la carga llena
export const BOOST_ACCEL = 260 // u/s² de más
export const BOOST_SPEED_FACTOR = 1.15 // velocidad máxima sobre la pista
export const BOOST_FADE_S = 0.25 // al final, el tope baja poco a poco (sin frenazo)
/** Golpe (u/s de velocidad que se pierde contra el muro o el rival) que cuenta como choque; un roce no. */
export const CRASH_MIN_SPEED = 60

// Rebufo: detrás del rival, en su estela.
export const DRAFT_MIN_DIST = 40
export const DRAFT_MAX_DIST = 190
export const DRAFT_CONE = (14 * Math.PI) / 180
export const DRAFT_MIN_SPEED = 300 // los dos
export const DRAFT_HOLD_S = 0.4 // hay que aguantar detrás
export const DRAFT_SPEED_FACTOR = 1.06
export const DRAFT_ACCEL = 90 // u/s² de más
export const DRAFT_FADE_S = 0.3 // al salir de la estela
