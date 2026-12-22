// Los circuitos como datos. Trazados propios que recuerdan al lugar real.

import { fillet, spline } from './curves'
import { type Track, type TrackDef, buildTrack } from './track'

export type CircuitId = 'indianapolis' | 'monaco' | 'amorebieta' | 'rovaniemi' | 'alonso'
export const CIRCUIT_IDS: CircuitId[] = ['indianapolis', 'monaco', 'amorebieta', 'rovaniemi', 'alonso']

const c = (x: number, y: number, r: number) => ({ x, y, r })

// Indianápolis: óvalo de cuatro curvas, recto inferior hacia la derecha. En el interior,
// un muro que deja 40 u hasta el borde de la pista: cruzar el infield nunca compensa.
const indianapolis: TrackDef = {
  id: 'indianapolis',
  name: 'Indianápolis',
  tagline: 'Asfalto · rápido',
  center: fillet([c(0, 650, 0), c(1200, 650, 380), c(1200, -650, 380), c(-1200, -650, 380), c(-1200, 650, 380)]),
  width: 200,
  runoff: 80,
  base: 'asphalt',
  obstacles: [fillet([c(980, 430, 160), c(980, -430, 160), c(-980, -430, 160), c(-980, 430, 160)])],
  theme: 'oval',
  car: 'f1',
}

// Mónaco: callejero estrecho. Recta de salida, dos 90° seguidos, chicane (izquierda-derecha),
// una horquilla cuadrada y un último 90° que devuelve a la recta.
const monaco: TrackDef = {
  id: 'monaco',
  name: 'Mónaco',
  tagline: 'Asfalto · técnico',
  center: fillet([
    c(500, 1200, 0), // meta, en la recta
    c(1500, 1200, 170), // 90° a la izquierda tras la recta
    c(1500, 550, 170),
    c(1000, 550, 170),
    c(1000, 100, 170),
    c(600, 100, 150), // chicane
    c(600, 440, 150),
    c(-600, 440, 140), // horquilla
    c(-600, 800, 140),
    c(-200, 800, 150),
    c(-200, 1200, 150),
  ]),
  width: 140,
  runoff: 50,
  base: 'asphalt',
  theme: 'city',
  car: 'f1',
}

// Amorebieta: tierra, curvas amplias y encadenadas.
const amorebieta: TrackDef = {
  id: 'amorebieta',
  name: 'Amorebieta',
  tagline: 'Tierra · curvas amplias',
  center: spline([
    { x: 100, y: 900 },
    { x: 700, y: 900 },
    { x: 1300, y: 800 },
    { x: 1700, y: 400 },
    { x: 1500, y: -100 },
    { x: 1000, y: -300 },
    { x: 650, y: 0 },
    { x: 250, y: 150 },
    { x: -150, y: -150 },
    { x: -600, y: -450 },
    { x: -1150, y: -250 },
    { x: -1350, y: 250 },
    { x: -1100, y: 700 },
    { x: -500, y: 900 },
  ]),
  width: 200,
  runoff: 80,
  base: 'dirt',
  theme: 'dirt',
  car: 'rally',
}

// Rovaniemi: rally de nieve entre bosque, con placas de hielo en algunas curvas.
const rovaniemi: TrackDef = {
  id: 'rovaniemi',
  name: 'Rovaniemi',
  tagline: 'Nieve y hielo',
  center: fillet([
    c(0, 800, 0), // meta, en la recta
    c(1500, 800, 300),
    c(1600, 0, 280),
    c(1000, -400, 260),
    c(900, -1000, 240),
    c(-200, -1100, 280),
    c(-500, -500, 240),
    c(-1400, -300, 260),
    c(-1500, 800, 300),
  ]),
  width: 200,
  runoff: 80,
  base: 'snow',
  // Placas de hielo en la 2.ª, la 4.ª y la 7.ª curva.
  patches: [
    { from: 0.245, to: 0.28, surface: 'ice' },
    { from: 0.395, to: 0.43, surface: 'ice' },
    { from: 0.69, to: 0.73, surface: 'ice' },
  ],
  theme: 'snow',
  car: 'rally-snow',
}

// GP Fernando Alonso: trazado propio, el más largo y exigente. En sentido de carrera: recta
// de salida y frenada fuerte, subida y curva amplia, eses rápidas, horquilla muy cerrada,
// bajada y chicane, y zona lenta encadenada antes de volver a la recta. Entre tramos quedan
// al menos width + 2·runoff para que ni muros ni escape se pisen, y ningún radio baja de
// width/2 + runoff (el muro interior no se dobla sobre sí mismo).
const alonso: TrackDef = {
  id: 'alonso',
  name: 'GP Fernando Alonso',
  tagline: 'Asfalto · largo y técnico',
  center: fillet([
    c(-600, 850, 0), // meta, en la recta
    c(1400, 850, 150), // frenada fuerte
    c(1400, -950, 300),
    c(900, -950, 200), // eses rápidas
    c(650, -710, 200),
    c(350, -980, 200),
    c(50, -710, 200),
    c(-250, -980, 200),
    c(-1200, -980, 135), // horquilla
    c(-1200, -710, 135),
    c(-750, -710, 130),
    c(-570, -420, 130),
    c(-100, -420, 130), // chicane
    c(50, -270, 130),
    c(300, -270, 130),
    c(450, -420, 130),
    c(1050, -420, 150),
    c(1050, 500, 150), // zona lenta encadenada
    c(650, 500, 140),
    c(650, 10, 140),
    c(250, 10, 140),
    c(250, 500, 140),
    c(-150, 500, 140),
    c(-150, 10, 140),
    c(-550, 10, 140),
    c(-550, 400, 140),
    c(-1350, 400, 140),
    c(-1350, 850, 150),
  ]),
  width: 170,
  runoff: 40,
  base: 'asphalt',
  theme: 'gp',
  car: 'f1',
}

export const TRACKS: Record<CircuitId, Track> = {
  indianapolis: buildTrack(indianapolis),
  monaco: buildTrack(monaco),
  amorebieta: buildTrack(amorebieta),
  rovaniemi: buildTrack(rovaniemi),
  alonso: buildTrack(alonso),
}

export function trackById(id: CircuitId): Track {
  return TRACKS[id]
}

/** Hash FNV-1a de 32 bits (estable entre navegadores). */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** 'random' (o un valor desconocido) se resuelve con una semilla del `matchId`. */
export function resolveCircuit(value: string | undefined, matchId: string): CircuitId {
  if (value !== undefined && (CIRCUIT_IDS as string[]).includes(value)) return value as CircuitId
  return CIRCUIT_IDS[hash(matchId) % CIRCUIT_IDS.length]!
}
