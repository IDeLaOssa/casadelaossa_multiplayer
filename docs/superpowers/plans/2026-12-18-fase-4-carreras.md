# Fase 4 — Carreras 1v1: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Carreras de coches 1v1 vistas desde arriba, a 3 vueltas en 4 circuitos, jugables en tiempo real entre dos navegadores, con vista previa de circuitos al retar.

**Architecture:** Física propia, pura y determinista (Phaser solo dibuja). Cada navegador simula **su coche** con su entrada y manda su estado ~30/s; el coche rival se interpola y solo sirve para dibujar y para el choque que cada uno aplica a su propio coche. El anfitrión marca la salida, recibe los tiempos de llegada y decide el ganador. Circuitos como datos (línea central + anchuras + suelos) de los que salen muros, dibujo, minimapa y vista previa. Todo indexado por jugador (pensado para N), aunque se juegue 1v1.

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Phaser 3.90 (chunk diferido, solo dibuja), Firebase (canal realtime existente: WebRTC + relé RTDB).

**Spec:** `docs/superpowers/specs/2026-12-18-carreras-design.md` (y §9.4 de `2026-12-15-minijuegos-design.md`). Patrón de referencia: `src/games/basketball/*` y `src/games/futsal/*` (controller, protocol, store, index, dev, e2e).

## Global Constraints

- 3 vueltas; gana el menor tiempo de carrera medido por cada uno desde la salida común; empate exacto (mismo ms) → empate. Si el segundo no llega 30 s después del primero, gana el primero.
- Circuitos: `indianapolis` «Indianápolis» (asfalto, óvalo de 4 curvas, rápido), `monaco` «Mónaco» (asfalto, callejero estrecho: curvas de 90°, horquilla, chicane), `amorebieta` «Amorebieta» (tierra, curvas amplias), `rovaniemi` «Rovaniemi» (nieve con placas de hielo, bosque). Opción `circuit` con esos valores más `random` «Al azar» (última tarjeta); preseleccionado `indianapolis`.
- «Al azar» se resuelve con una semilla del `matchId` (igual en los dos navegadores); no se escribe en Firestore. Sin cambios en `firestore.rules`.
- Sin puntos de control: fuera de pista (hierba/arena a los lados) frena mucho; atajar nunca compensa; una vuelta cuenta al cruzar la meta hacia delante habiendo recorrido ≥ 90 % de la vuelta.
- Choques entre coches: cada lado aplica el empujón **solo a su coche**, con impulso limitado. Muros en el borde exterior del recinto y en obstáculos anti-atajo; nunca te quedas atascado.
- Controles ordenador: acelerar W/↑, frenar/marcha atrás S/↓, girar A/D o ←/→, **freno de mano Espacio** (`action1`). Móvil: ◀ ▶ a la izquierda; «Frenar» y «Derrapar» a la derecha; **acelera solo mientras no frena**.
- Cámara sigue a mi coche con zoom, adelantada en la dirección de avance, se aleja algo con la velocidad; **no gira**. Minimapa arriba a la derecha. Al terminar yo, la cámara se aleja hasta ver el circuito entero.
- HUD: vuelta «2/3», mi tiempo, posición «1.º»/«2.º», diferencia con el rival «+1,4 s»/«−0,8 s», indicador de conexión (`court/hud.ts`). Rendirse = el botón «Abandonar» que ya pone la pantalla de partida (`src/ui/screens/match.ts`); el juego no añade otro.
- Yo amarillo, rival rojo, avatar pequeño encima del coche (`court/avatars.ts`).
- Se quitan del catálogo el billar y el fútbol de cartas (y sus iconos); sus ids siguen en `GameId` y en las reglas.
- `session.finish({ winner, score: "m:ss.d-m:ss.d" })` (tiempo anfitrión-invitado; `"DNF"` para quien no terminó).
- Bucle a 60 Hz; `st` 30/s en p2p y 15/s en relé.
- Modo e2e (solo `VITE_USE_EMULATORS === 'true'`): `localStorage['rc-laps']` cambia el número de vueltas; `.rc-root[data-transport]` y `window.__rcView`.
- Textos en español; tests con nombres y correos ficticios. Commits en español con las líneas `Co-Authored-By` / `Claude-Session` de la sesión. No romper los otros juegos.

## Review Focus

1. Salida con lag (relé, 150 ms): ninguno puede moverse antes del «¡Ya!» y los dos arrancan a la vez con un error ≤ la mitad de la diferencia de latencias; el tiempo de cada uno cuenta desde su propia salida. → test en Task 4.
2. Ir y volver sobre la meta, o dar la vuelta marcha atrás, no suma vueltas; empezar detrás de la línea de meta (parrilla) no cuenta la primera cruzada como vuelta completada. → test en Task 3.
3. Choque con lag: un coche rival dibujado encima del mío (solapamiento grande por un salto de interpolación) no me lanza fuera ni me mete en un muro. → test en Task 2.
4. El que termina primero recarga la página o pierde la conexión antes de que el anfitrión reciba su tiempo: el tiempo no se pierde (pendiente en sessionStorage y repetido hasta acuse) y el resultado es el mismo en los dos lados. → test en Task 4.
5. Coche a máxima velocidad contra un muro en ángulo agudo o en una esquina de obstáculo: no atraviesa el muro (subpasos) ni queda atrapado. → test en Task 2.

---

## Mapa de ficheros

- `src/games/racing/config.ts` — constantes de física, carrera y `raceLaps()`.
- `src/games/racing/track.ts` — tipo de circuito, `buildTrack`, proyección sobre la línea central, suelos, muros, parrilla.
- `src/games/racing/tracks.ts` — los 4 circuitos como datos y `TRACKS`, `trackById`, `resolveCircuit`.
- `src/games/racing/car.ts` — física del coche, muros y choque entre coches.
- `src/games/racing/race.ts` — progreso, vueltas, clasificación, diferencias, reglas de final.
- `src/games/racing/protocol.ts`, `controller.ts`, `store.ts`, `input.ts`, `touch.ts` — red y entrada.
- `src/games/racing/preview.ts` — miniatura animada del circuito (canvas 2D, sin Phaser).
- `src/games/racing/render.ts`, `index.ts`, `racing.css`, `dev.ts`, `dev/racing.html` — dibujo, módulo y banco de pruebas.
- `src/core/contracts.ts` (opciones con vista previa), `src/ui/components/outgoing-challenge.ts`, `challenge-toast.ts`, `vs-screen.ts`, `src/ui/screens/match.ts`, `src/ui/catalog.ts`, `src/ui/components/game-icon.ts`, `src/games/registry.ts`, `vite.config.ts`.
- Tests en `tests/games/racing/` y `tests/ui/`; e2e en `e2e/racing.e2e.mjs`.

---

### Task 1: Circuitos — geometría y los 4 trazados

**Files:**
- Create: `src/games/racing/config.ts`, `track.ts`, `tracks.ts`
- Test: `tests/games/racing/track.test.ts`

**Interfaces (Produces):**

```ts
// track.ts
export type Vec = { x: number; y: number }
export type Surface = 'asphalt' | 'dirt' | 'snow' | 'ice' | 'grass'
export type TrackDef = {
  id: CircuitId; name: string; tagline: string          // «Asfalto · rápido»
  center: Vec[]                                          // línea central cerrada (sin repetir el primero), sentido de carrera
  width: number                                          // anchura de pista
  runoff: number                                         // franja de fuera de pista a cada lado (luego, muro)
  base: Exclude<Surface, 'grass'>                        // suelo de la pista
  patches?: { from: number; to: number; surface: Surface }[] // tramos (fracción 0..1 de la vuelta) con otro suelo, p. ej. hielo
  obstacles?: Vec[][]                                    // polígonos de muro anti-atajo
  theme: 'oval' | 'city' | 'dirt' | 'snow'               // para el dibujo
}
export type Track = TrackDef & {
  pts: Vec[]; cum: number[]; length: number              // línea central remuestreada (≤ 20 u) y longitudes acumuladas
  walls: [Vec, Vec][]                                    // bordes exterior/interior a width/2 + runoff, más obstáculos
  bounds: { x0: number; y0: number; x1: number; y1: number }
}
export function buildTrack(def: TrackDef): Track
export function project(t: Track, p: Vec, hint?: number): { s: number; d: number; i: number } // s: arco [0,length), d: distancia lateral con signo; hint = i previo para buscar cerca
export function surfaceAt(t: Track, p: Vec, hint?: number): Surface // |d| > width/2 → 'grass'
export function gridSlot(t: Track, slot: 0 | 1 | 2 | 3): { x: number; y: number; angle: number } // detrás de la meta (s = 0), filas de 2, slot 0 a la izquierda
export function pointAt(t: Track, s: number): { x: number; y: number; angle: number }
// tracks.ts
export type CircuitId = 'indianapolis' | 'monaco' | 'amorebieta' | 'rovaniemi'
export const TRACKS: Record<CircuitId, Track>
export const CIRCUIT_IDS: CircuitId[] // en ese orden
export function resolveCircuit(value: string | undefined, matchId: string): CircuitId // 'random' o desconocido → hash estable de matchId
```

`config.ts`: `TICK_HZ = 60`, `SUBSTEPS = 4`, `LAPS = 3`, `LAP_MIN_FRACTION = 0.9`, `FINISH_GRACE_MS = 30_000`, `COUNTDOWN_MS = 3000`, constantes de coche (Task 2) y `raceLaps()` (lee `rc-laps` 1..5 solo con emuladores, como `matchMs()` del baloncesto).

- [ ] **Step 1: Tests** (para cada circuito de `TRACKS`):
  - `la línea central es cerrada y sin autointersecciones` y `length` entre 3000 y 9000 u.
  - `los muros no tienen huecos`: andar por la línea central y, en 200 puntos, lanzar rayos perpendiculares a ambos lados: cada rayo choca con un muro a una distancia entre `width/2` y `width/2 + runoff + 1`.
  - `la parrilla está en pista y detrás de la meta`: `surfaceAt(gridSlot(i)) !== 'grass'` y su `s` está en `(length − 200, length)`.
  - `atajar no compensa`: para 400 pares de puntos de la línea central (a, b) cuyo segmento recto no corta ningún muro, `dist(a,b) / OFF_MAX_SPEED ≥ arco(a→b) / MAX_SPEED`. (Constantes de Task 2, definidas ya aquí en `config.ts`.)
  - `project` devuelve `d≈0` sobre la línea central y `|d|≈width/2` en el borde; `surfaceAt` devuelve el tramo de hielo en `rovaniemi` y `'grass'` fuera.
  - `resolveCircuit('random', 'm1') === resolveCircuit('random', 'm1')`; sobre 200 matchIds salen los 4; `resolveCircuit('monaco','x') === 'monaco'`; `resolveCircuit('xx','x')` es uno de los 4.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar. Trazados propios (que recuerden el lugar sin calcarlo); el óvalo lleva un muro/obstáculo en el interior para que cruzarlo no compense; Mónaco con pista más estrecha (`width` ≈ 140) que Indianápolis (≈ 200).
- [ ] **Step 4:** verde + `npx tsc --noEmit`.
- [ ] **Step 5:** Commit `feat(carreras): circuitos Indianápolis, Mónaco, Amorebieta y Rovaniemi`.

---

### Task 2: Física del coche — derrape, freno de mano, suelos, muros y choques

**Files:**
- Create: `src/games/racing/car.ts`
- Modify: `src/games/racing/config.ts`
- Test: `tests/games/racing/car.test.ts`

**Interfaces:**
- Consumes: Task 1 (`Track`, `surfaceAt`, `project`).
- Produces:

```ts
export type Car = { x: number; y: number; vx: number; vy: number; angle: number; skid: number } // skid 0..1 para marcas y dibujo
export type CarInput = { throttle: number; steer: number; handbrake: boolean } // throttle -1..1 (−1 frena/marcha atrás), steer -1..1
export function newCar(t: Track, slot: 0 | 1 | 2 | 3): Car
export function stepCar(c: Car, inp: CarInput, t: Track, dt: number, hint?: number): Car // pura; subpasos dentro; incluye muros
export function bumpCar(mine: Car, other: { x: number; y: number; vx: number; vy: number }): Car // solo cambia `mine`
export const CAR_RADIUS: number // choque como círculo
```

Modelo arcade (decisión del constructor dentro de esto): velocidad descompuesta en longitudinal/lateral; el agarre lateral depende del suelo (`asphalt > dirt > snow > ice`; `grass` frena y limita a `OFF_MAX_SPEED`); con `handbrake` el agarre lateral trasero cae (p. ej. ×0,25), frena un poco y el giro aumenta; al soltar, el agarre vuelve en ~400 ms. Giro proporcional a la velocidad (parado no gira). `MAX_SPEED`, `OFF_MAX_SPEED`, agarres y el impulso máximo `BUMP_MAX` en `config.ts`.

- [ ] **Step 1: Tests:**
  - `acelerando en recta llega a MAX_SPEED y no la pasa`; `en hierba no pasa de OFF_MAX_SPEED`.
  - `parado y girando no rota`; `marcha atrás con throttle −1 desde parado`.
  - `girar fuerte a tope en asfalto desliza menos que en tierra, y en tierra menos que en hielo` (ángulo entre velocidad y morro tras 1 s).
  - `con freno de mano y giro el coche derrapa (skid > 0,5) y gira más que sin él; al soltar recupera el agarre`.
  - `contra un muro a máxima velocidad, en 30°, 60° y 90°, y contra la esquina de un obstáculo: no lo atraviesa y pierde velocidad`; `1000 pasos empujando contra un muro: sigue dentro del recinto y puede salir dando marcha atrás`.
  - `bumpCar con el rival solapado al 90 % solo cambia mi velocidad en ≤ BUMP_MAX y me separa`; `bumpCar sin contacto no cambia nada`; `bumpCar nunca me deja dentro de un muro` (aplicar `stepCar` tras el empujón junto a un muro).
  - `stepCar es determinista`: mismas entradas → mismo resultado.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(carreras): física del coche con derrape, freno de mano y choques`.

---

### Task 3: Carrera — progreso, vueltas, clasificación y final

**Files:**
- Create: `src/games/racing/race.ts`
- Test: `tests/games/racing/race.test.ts`

**Interfaces:**
- Consumes: Task 1 (`project`), Task 2 (`Car`).
- Produces:

```ts
export type Progress = { lap: number; s: number; i: number; dist: number; finishMs: number | null; trace: number[] }
// lap: vueltas completadas; dist: recorrido total con signo (lap·length + avance), usado para ordenar;
// trace[k]: ms de carrera en que dist alcanzó k·TRACE_STEP (para diferencias en segundos)
export function newProgress(t: Track, car: Car): Progress // parrilla detrás de la meta: dist ligeramente negativo
export function updateProgress(p: Progress, t: Track, car: Car, raceMs: number, laps: number): Progress
export function standings(ps: Record<string, Pick<Progress, 'dist' | 'finishMs'>>): string[] // terminados por finishMs, luego por dist
export function gapMs(ahead: Progress, behind: Progress, nowMs: number): number // ms que «behind» va por detrás
export type RaceOutcome = { winner: string | 'draw' | null; done: boolean } // null mientras no se decide
export function decide(finish: Record<string, number | null>, firstFinishHostMs: number | null, hostNowMs: number): RaceOutcome
```

Reglas: una vuelta suma al cruzar `s = 0` hacia delante con lo recorrido desde la última vuelta ≥ `LAP_MIN_FRACTION · length`; cruzarla hacia atrás resta avance (no vueltas). Al completar `laps` vueltas, `finishMs = raceMs` (fijo). `decide`: todos terminados → menor tiempo (igual → `'draw'`); si alguien terminó y han pasado `FINISH_GRACE_MS` desde `firstFinishHostMs` → gana el mejor de los terminados.

- [ ] **Step 1: Tests:**
  - `3 vueltas por la línea central → lap 3 y finishMs`; `la salida desde la parrilla no cuenta la primera cruzada como vuelta`.
  - `ir y volver 10 veces sobre la meta no suma vueltas`; `dar una vuelta entera marcha atrás no suma`.
  - `standings`: terminado antes que no terminado; entre no terminados, más `dist` primero; con 4 jugadores ordena bien.
  - `gapMs`: el de detrás pasa por un punto 1400 ms después → `gapMs ≈ 1400`.
  - `decide`: `{a:90000,b:91000}` → a; `{a:90000,b:90000}` → draw; `{a:90000,b:null}` a los 29 s → `null`, a los 30 s → a.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(carreras): vueltas, clasificación y reglas del final`.

---

### Task 4: Red — protocolo, controlador y reanudación

**Files:**
- Create: `src/games/racing/protocol.ts`, `controller.ts`, `store.ts`, `input.ts`
- Test: `tests/games/racing/protocol.test.ts`, `controller.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:

```ts
// input.ts — W/↑ = moveY −1 → throttle +1; S/↓ → throttle −1; moveX → steer; action1 → handbrake.
// `autoThrottle()`: si devuelve true (pad táctil en uso) y no se frena, throttle = +1.
export function createInputReader(input: InputSource, autoThrottle?: () => boolean): () => CarInput
// controller.ts
export type RacerView = { car: Car; progress: Progress; name: string; side: 'host' | 'guest' }
export type RcView = {
  track: Track; laps: number; me: RacerView; rivals: RacerView[]   // rivals interpolados; array para N
  phase: 'waiting' | 'countdown' | 'racing' | 'finished' | 'over'; countdownMs: number; raceMs: number
  order: string[]; gapMs: number | null; transport: 'p2p' | 'relay' | 'store'; rttMs: number | null
  result: RaceOutcome | null; finishTimes: Record<string, number | null>
}
export type Clock = { now(): number; every(ms: number, fn: () => void): () => void } // como el del baloncesto
export function startRacing(session: MatchSession, circuit: CircuitId, onFrame: (v: RcView) => void, clock?: Clock): { ready(): void; stop(): void }
```

Copiar de `src/games/basketball/{controller,protocol,store}.ts` el andamiaje: `hi`/`ho` para latencia, `epoch` del anfitrión + `resume`, pendientes en sessionStorage (prefijo `rc-`), validación estricta en `parseMsg`, envío de `st` 30/s (p2p) o 15/s (relé) e interpolación del rival (50/100 ms). Mensajes:
- `st {seq, car, lap, dist, fin?}` + parte del anfitrión `{epoch, phase, cd?}`; `cd` = ms que faltan para el «¡Ya!» en el anfitrión al enviar.
- **Salida:** cuando los dos están listos, el anfitrión fija `goAt = ahora + COUNTDOWN_MS`; el invitado toma su `goAt = llegada + cd − latencia/2`. Antes de `goAt` la entrada se ignora (coche quieto). `raceMs = now − goAt` de cada uno.
- **Llegada:** `fin {ms}` del invitado, pendiente en `rc-fin:{matchId}` y repetido hasta `fack`. El anfitrión aplica `decide` con su reloj y manda `over {winner, times}` repetido; los dos llaman a `session.finish` desde la perspectiva propia (`winner` → 'me' | 'opponent' | 'draw'). Durante los 30 s de gracia, el que terminó ve la cámara alejada.
- **Recarga:** mi coche y progreso se guardan en sessionStorage (`rc-me:{matchId}`) y se recuperan; el anfitrión recargado sigue con `resume {phase, goAgoMs, finish}` del invitado (como el baloncesto).
- Choque: cada tick, `bumpCar(miCoche, rivalInterpolado)`.

- [ ] **Step 1: Tests de protocolo:** ida y vuelta de `st`, `fin`, `fack`, `over`, `resume`; rechazo de NaN, `lap` negativo, `ms` fuera de `[0, 3_600_000]`, `phase` desconocida.
- [ ] **Step 2: Tests de controlador** (andamiaje de `tests/games/basketball/controller.test.ts`: reloj falso, sesión local, red con latencia y pérdida):
  - `con 150 ms por relé nadie se mueve antes del ¡Ya! y los dos arrancan con ≤ 20 ms de diferencia (latencias simétricas)`.
  - `el invitado gana por 1 s con 150 ms de lag: los dos reciben finish con el mismo ganador y score con los dos tiempos`.
  - `el invitado termina y recarga antes de que llegue su fin: el anfitrión lo recibe tras la recarga y el resultado no cambia`; también con el `fin` perdido 3 veces.
  - `el segundo no termina: a los 30 s del primero, finish con winner del primero y score 'm:ss.d-DNF'`.
  - `tiempos iguales al ms → draw`.
  - `recarga del anfitrión en plena carrera: sigue la carrera con la misma salida`.
  - `stop()` a mitad de carrera (lo que pasa al pulsar «Abandonar») cancela temporizadores y escuchas.
- [ ] **Step 3:** FAIL. **Step 4:** Implementar. **Step 5:** verde + `tsc`.
- [ ] **Step 6:** Commit `feat(carreras): red, salida sincronizada y llegada a meta`.

---

### Task 5: Vista previa de circuitos en el reto y limpieza del catálogo

**Files:**
- Create: `src/games/racing/preview.ts`
- Modify: `src/core/contracts.ts`, `src/ui/components/outgoing-challenge.ts`, `challenge-toast.ts`, `vs-screen.ts`, `src/ui/screens/match.ts`, `src/ui/catalog.ts`, `src/ui/components/game-icon.ts`, CSS de la interfaz donde vivan `.challenge-options`; `docs/superpowers/specs/2026-12-15-minijuegos-design.md` (marcar billar y fútbol de cartas como descartados)
- Test: `tests/games/racing/preview.test.ts`, tests de `outgoing-challenge`, `challenge-toast`, `vs-screen`, `catalog` existentes (ampliar)

**Interfaces:**
- Consumes: Task 1 (`TRACKS`, `resolveCircuit`, `CIRCUIT_IDS`).
- Produces:

```ts
// contracts.ts
export type GameOptionChoice = { value: string; label: string; detail?: string; preview?: () => HTMLElement }
export type GameOption = { key: string; label: string; choices: GameOptionChoice[]; display?: 'select' | 'cards' }
// GameModule gana:
resolveOptions?(options: Record<string, string>, matchId: string): Record<string, string>
// preview.ts
export function trackPreview(id: CircuitId | 'random', opts?: { animate?: boolean; px?: number }): HTMLElement // canvas 2D: trazado, meta, cochecito dando vueltas (requestAnimationFrame, se para al quitarse del DOM); 'random' pinta «?»
export const circuitOption: GameOption // key 'circuit', label 'Circuito', display 'cards', choices de CIRCUIT_IDS + random, con detail = tagline y preview
```

- `outgoing-challenge`: con `display: 'cards'`, la opción se pinta como fila de tarjetas-radio (`.option-cards`, `role="radiogroup"`) con miniatura, nombre y detalle; preseleccionada la primera; desplazable en horizontal en móvil. El envío recoge el valor del radio igual que hoy los `select`.
- `challenge-toast`: si el juego tiene opción `cards`, debajo del título muestra miniatura pequeña (sin animar) + nombre del valor elegido («Al azar» con «?»).
- `vs-screen` / `match.ts`: `showVs` recibe `options` resueltas (`module.resolveOptions?.(m.options, matchId) ?? m.options`) y, con opción `cards`, muestra miniatura + nombre del circuito real.
- Catálogo: fuera `billiards` y `cardsoccer` de `GAME_CATALOG` y sus iconos; `gameName` sigue devolviendo el id para cualquier partida antigua.

- [ ] **Step 1: Tests:**
  - `trackPreview('monaco')` devuelve un canvas con `aria-label` «Mónaco»; `trackPreview('random')` contiene «?»; con `animate` se para al quitarlo del DOM (rAF simulado deja de pedirse).
  - Reto a carreras: aparecen 5 tarjetas en orden (Indianápolis, Mónaco, Amorebieta, Rovaniemi, Al azar), Indianápolis marcada; elegir Mónaco y enviar → `sendChallenge(..., 'racing', { circuit: 'monaco' })`. El fútbol sigue con su desplegable de porteros.
  - Aviso de reto a carreras con `{circuit:'random'}` muestra «Al azar»; con `monaco`, «Mónaco».
  - VS de una partida de carreras con `random` muestra el nombre que da `resolveCircuit(..., matchId)`.
  - El catálogo ya no lista Billar ni Fútbol de cartas.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar (el módulo de carreras aún no está en `registry`: los tests de UI usan un módulo de prueba con `circuitOption`; Task 6 lo engancha). **Step 4:** `npx vitest run` y `tsc` en verde (ajustar tests existentes que contaban 7 juegos en el catálogo).
- [ ] **Step 5:** Commit `feat(retos): vista previa de circuitos; fuera billar y fútbol de cartas`.

---

### Task 6: Dibujo, entrada táctil, módulo y banco de pruebas

**Files:**
- Create: `src/games/racing/render.ts`, `touch.ts`, `index.ts`, `racing.css`, `dev.ts`, `dev/racing.html`
- Modify: `src/games/registry.ts`, `vite.config.ts`
- Test: `tests/games/racing/render.test.ts`, `touch.test.ts`, `module.test.ts`

**Interfaces (Produces):**

```ts
export const racingModule: GameModule // id 'racing', name 'Carreras', mode 'realtime', options [circuitOption], resolveOptions (circuit → resolveCircuit), preload: () => import('phaser')
export function createRacePad(): InputSource & { el: HTMLElement; active(): boolean } // ◀ ▶ | Frenar, Derrapar; active() = se ha tocado alguna vez (activa el acelerado automático)
export function cameraFor(v: RcView, viewW: number, viewH: number): { x: number; y: number; zoom: number } // centro adelantado según la velocidad; zoom baja con la velocidad; tras terminar yo, encuadra track.bounds
```

Diseño: Phaser dibuja el circuito una vez en una textura grande (asfalto/tierra/nieve/hielo con bordes, hierba o arena fuera, muros, línea de meta a cuadros; tema por circuito: gradas en Indianápolis, edificios y agua en Mónaco, árboles y piedras en Amorebieta, pinos nevados en Rovaniemi), coches como rectángulos redondeados amarillo/rojo con el avatar pequeño encima (`avatarCanvas` de `court/avatars.ts`), marcas de derrape cuando `skid > 0,5` (se desvanecen), cámara de `cameraFor` (sin rotación). DOM encima: minimapa (canvas pequeño arriba a la derecha con el trazado y dos puntos), HUD (vuelta, tiempo `formatRaceTime`, «1.º»/«2.º», diferencia «+1,4 s», `netText`/`netLevel` de `court/hud.ts`), cuenta atrás grande «3·2·1·¡YA!», espera del rival, resultado. Texto de controles bajo el juego: «Acelerar: W o ↑ · Frenar: S o ↓ · Girar: A/D o ←/→ · Derrapar: Espacio (freno de mano)»; en táctil: «Acelera solo · ◀ ▶ para girar · Frenar · Derrapar». Raíz `.rc-root` con `data-transport` y `window.__rcView` solo con emuladores. Página dev con dos coches locales (como `dev/basketball.html`).

- [ ] **Step 1: Tests:**
  - `racingModule` está en `registry` con la opción `circuit`; `resolveOptions({circuit:'random'}, 'm1')` da un id concreto.
  - Montaje: nombres, «Vuelta 1/3», `0:00.0`, texto de controles, minimapa; cuenta atrás visible en `countdown`.
  - `createRacePad`: pulsar ◀ → `moveX −1`; «Frenar» → `moveY +1`; «Derrapar» → `action1 1`; `active()` true tras el primer toque; con `active()` y sin frenar, `createInputReader` da `throttle +1`.
  - `cameraFor`: parado, centrada en el coche con zoom máximo; a máxima velocidad hacia la derecha, adelantada a la derecha y con menos zoom; con `phase: 'finished'` encuadra `bounds`.
  - Render con Phaser simulado: dos coches con textura de avatar; marcas de derrape solo con `skid > 0,5`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc` + `npm run build`; capturas (Playwright, mirada a mano) en escritorio, iPhone 13 en vertical y en horizontal, de los 4 circuitos y de la fila de tarjetas del reto.
- [ ] **Step 5:** Commit `feat(carreras): dibujo, cámara, minimapa, pad táctil y módulo`.

---

### Task 7: e2e entre dos navegadores

**Files:** Create `e2e/racing.e2e.mjs` (calcado de `e2e/basketball.e2e.mjs`).

Pasos: A y B entran con `rc-laps = 1`; A reta a B a carreras eligiendo la tarjeta «Indianápolis» (comprobar que la fila de tarjetas tiene 5 y que el aviso de B dice «Indianápolis»); por WebRTC los dos en la pista (`p2p`), cuenta atrás, A conduce con un bot que sigue la línea central (lee `__rcView`: gira hacia el punto de la línea central 150 u por delante, acelera) y B se queda quieto; a los 30 s de gracia (o al terminar los dos) partida `finished` con A ganador y ELO aplicado; lo mismo por relé; móvil (iPhone 13): aparece el pad, el coche acelera solo y ◀ lo hace girar; cerrar la pestaña del rival muestra la espera.

- [ ] **Step 1:** Escribir la e2e. **Step 2:** `npx firebase emulators:exec --only auth,firestore,database "node e2e/racing.e2e.mjs"` en verde (si el bot es inestable por los ~14 fps de la nube, documentarlo y que al menos el paso por WebRTC pase). Repasar también `e2e/basketball.e2e.mjs` y `e2e/futsal.e2e.mjs` por si el cambio del catálogo o de las opciones del reto los rompe.
- [ ] **Step 3:** Commit `test(carreras): e2e entre dos navegadores`.
