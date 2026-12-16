# Fase 3a — Fútbol sala: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fútbol sala 1v1 jugable en tiempo real entre dos navegadores: un jugador por bando, porteros automáticos, chute con carga, regate, robo, 3 minutos y gol de oro.

**Architecture:** Se saca del air hockey el «netcode» anfitrión/invitado (saludo, espera, pausa por pestaña oculta, epoch + resume, instantáneas finales, interpolación) a un módulo genérico `src/games/realtime/host-guest.ts`, y el air hockey pasa a usarlo sin cambiar su comportamiento (sus tests siguen verdes). El fútbol sala aporta solo su física pura y determinista (`physics.ts`, `keeper.ts`), su protocolo, su adaptador al bucle genérico, su dibujo con Phaser y los controles táctiles. El anfitrión es autoritativo (spec §5.3).

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Phaser 3.90 (carga diferida, solo dibuja), Firebase (canal realtime ya existente).

**Spec:** `docs/superpowers/specs/2026-12-15-minijuegos-design.md` (§5.3 red, §9.2 fútbol sala). Patrón de referencia: `src/games/airhockey/*` y `docs/superpowers/plans/2026-12-17-fase-2-air-hockey.md`.

## Global Constraints

- Partido de 3 minutos de juego (el reloj se para durante las pausas de gol y de saque). Empate al acabar → gol de oro: el siguiente gol gana.
- Un jugador por bando + portero automático de tamaño normal en cada portería; se mueve por la línea siguiendo el balón con reflejos limitados. Dificultad ajustable: opción de reto `keeper` con valores `facil` / `normal` / `dificil` (por defecto `normal`), etiqueta «Porteros».
- Acciones: mover, chutar con carga de potencia, regate (recarga 2,5 s), robar. Regate activo + intento de robo → el robo falla y el defensor queda descolocado 600 ms.
- Anfitrión autoritativo a 60 Hz; instantáneas 20/s en p2p y 15/s en relé; entradas del invitado 30/s en p2p y 15/s en relé; interpolación con 100 ms de retraso; predicción local del propio jugador.
- `session.finish({ winner, score: "golesAnfitrión-golesInvitado" })`, con anfitrión = `players[0]` (formato que valida `src/ui/screens/match.ts`).
- Textos de la interfaz en español. Tests y e2e solo con nombres y correos ficticios (`@example.com`).
- Phaser solo dibuja y va en su propio chunk (`import('phaser')` diferido).
- Modo e2e (solo con `VITE_USE_EMULATORS === 'true'`): `localStorage['fs-match-ms']` acorta el partido; `.fs-root[data-transport]` expone el transporte; `net-force-relay` ya existe.
- Mensajes de commit en español, terminando con las líneas `Co-Authored-By` / `Claude-Session` de la sesión.

## Review Focus

1. Pulsaciones cortas (regate/robo de < 33 ms, o perdidas en el relé a 15/s) no deben perderse: se mandan como contadores crecientes, no como «tecla abajo».
2. Recarga del anfitrión a mitad de partido: el marcador **y el reloj** sobreviven (sessionStorage + `resume`), y un invitado no puede inflar ni el marcador ni el tiempo.
3. Final con empate: el reloj llega a 0 con empate → gol de oro, sin acabar ni con 0-0; el partido no termina hasta el gol.
4. En el móvil se puede jugar sin teclado: joystick y botones táctiles de ≥ 44 px, sin que el navegador haga scroll ni zoom al tocar.
5. Balón que entra por la esquina o rozando el poste: no atraviesa paredes ni porteros a velocidad máxima (subpasos), y un gol cuenta solo si el balón cruza la línea entre postes.

---

## Mapa de ficheros

- `src/games/realtime/host-guest.ts` — bucle genérico anfitrión/invitado (nuevo, sale de `airhockey/controller.ts`).
- `src/games/realtime/storage.ts` — `storageGet/Set/Remove` (movidos desde el controlador del air hockey).
- `src/games/airhockey/controller.ts` — pasa a ser un adaptador sobre `host-guest.ts`; misma API pública.
- `src/games/futsal/config.ts` — constantes y `matchMs()`.
- `src/games/futsal/physics.ts` — mundo, movimiento, balón, posesión, goles, reloj, acciones.
- `src/games/futsal/keeper.ts` — IA del portero.
- `src/games/futsal/protocol.ts` — mensajes `in` / `snap` / `hi` / `resume`, `parseMsg`, `snapWire`.
- `src/games/futsal/controller.ts` — adaptador del fútbol sala al bucle genérico, lectura de entrada, predicción.
- `src/games/futsal/touch.ts` — joystick y botones táctiles, `mergeInputs`.
- `src/games/futsal/render.ts`, `index.ts`, `futsal.css`, `dev.ts`, `dev/futsal.html` — dibujo, módulo y banco de pruebas.
- `src/games/registry.ts`, `vite.config.ts` — alta del juego y de la página dev.
- Tests en `tests/games/realtime/` y `tests/games/futsal/`; e2e en `e2e/futsal.e2e.mjs`.

---

### Task 1: Bucle anfitrión/invitado genérico

**Files:**
- Create: `src/games/realtime/host-guest.ts`, `src/games/realtime/storage.ts`
- Modify: `src/games/airhockey/controller.ts`, `src/games/airhockey/interp.ts` (si hace falta para el `interpolate` genérico)
- Test: `tests/games/realtime/host-guest.test.ts`; `tests/games/airhockey/controller.test.ts` **sin cambios** (debe seguir verde)

**Interfaces:**
- Produces:

```ts
export type Side = 'host' | 'guest'
export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }
export type Transport = 'p2p' | 'relay' | 'store'
export type HGView<W> = { world: W; mySide: Side; waiting: boolean; transport: Transport }

/** Lo que cada juego aporta al bucle. W = mundo, I = entrada del invitado, R = estado que sobrevive a una recarga del anfitrión. */
export interface HostGuestGame<W, I, R> {
  /** Prefijo de las claves de sessionStorage: `${key}-score:{matchId}` y `${key}-live:{matchId}`. */
  key: string
  initialWorld(): W
  /** Un paso fijo del anfitrión. `goal` true si en este paso hubo gol (se guarda `saveState`). */
  step(world: W, local: I, remote: I, dt: number): { world: W; goal: boolean }
  over(w: W): Side | null
  tick(w: W): number
  score(w: W): Record<Side, number>
  /** Entrada local del instante actual (anfitrión: la suya; invitado: la que manda). */
  readInput(now: number): I
  /** El anfitrión recibe una entrada del invitado (ya validada); devuelve la que usará en `now`. Permite suavizar. */
  hostReceive(incoming: I, now: number): void
  hostRemote(now: number, world: W): I
  // red
  inputWire(i: I): Record<string, unknown>          // sin `t` ni `seq`
  parseInput(x: Record<string, unknown>): I | null
  snapWire(w: W): Record<string, unknown>            // sin `t` ni `epoch`
  parseSnap(x: Record<string, unknown>): W | null
  interpolate(a: W, b: W, f: number): W              // el buffer no interpola a través de un gol (cambio de score)
  /** Mundo que pinta el invitado a partir del interpolado (predicción local). */
  guestView(sampled: W | null, latest: W | null, input: I, dt: number): W
  // recarga del anfitrión
  saveState(w: W): R
  parseState(x: unknown): R | null                   // valida rangos; null si no es posible
  restoreState(fresh: W, r: R): W
}

export function startHostGuest<W, I, R>(
  session: MatchSession,
  game: HostGuestGame<W, I, R>,
  onFrame: (v: HGView<W>) => void,
  clock?: Clock,
  opts?: { world?: W },
): { ready(): void; stop(): void }
```

Mensajes en la red: `{t:'in', seq, ...inputWire}`, `{t:'snap', epoch, ...snapWire}`, `{t:'hi'}`, `{t:'resume', state}`. El bucle valida `t`, `seq` (entero seguro ≥ 0) y `epoch` (string 1–32) y delega el resto en `parseInput` / `parseSnap` / `parseState`.

Comportamiento que se conserva tal cual del controlador actual del air hockey (constantes incluidas): DT, MAX_STEPS_PER_TICK 5, SILENCE_MS 3000, HELLO_MS 1000, SNAP_EVERY {3,4,4}, INPUT_EVERY {2,4,4}, FINAL_SNAPS 5, OVER_SHOW_MAX_MS 1000, SEQ_RESTART_GAP 1e6, RESUME_WINDOW_MS 15000, `ready()`, `visibilitychange`, epoch/resume ligado a la marca `live` y a la ausencia de estado guardado, reenvío de la instantánea final, `seq` del invitado desde `Date.now()`.

- [ ] **Step 1: Test del bucle con un juego de juguete.** En `tests/games/realtime/host-guest.test.ts`, con el `fakeClock` y `createLocalSession({sync:true})` que usa el test del air hockey, un juego mínimo (mundo `{tick, n, score, over}`; `step` suma `remote.v` a `n`; gol cuando `n ≥ 10`): `it('el anfitrión aplica la entrada del invitado y el invitado ve el mundo')`, `it('el estado guardado sobrevive a una recarga del anfitrión vía resume')`, `it('parseInput null descarta el mensaje')`.
- [ ] **Step 2:** `npx vitest run tests/games/realtime` → FAIL (no existe el módulo).
- [ ] **Step 3:** Implementar `host-guest.ts` moviendo la lógica de `startAirHockey`; mover los helpers de sessionStorage a `storage.ts`. El buffer de instantáneas pasa a ser genérico (`createSnapBuffer<W>(interpolate, tick, score)`), dentro de `host-guest.ts` o en `realtime/snap-buffer.ts`.
- [ ] **Step 4:** Reescribir `startAirHockey` como `startHostGuest(session, airhockeyGame(toWorld, session), onFrame, clock, opts)`, con la misma firma exportada y el mismo `View`. El suavizado del objetivo del invitado (`guestMove`) vive en `hostReceive` / `hostRemote`; la predicción del mazo propio en `guestView`; `R` es el marcador. `protocol.ts` y `interp.ts` del air hockey se reducen a lo que use el adaptador (sus tests pueden ajustarse solo si la función desaparece; el de controlador no se toca).
- [ ] **Step 5:** `npx vitest run tests/games` → todo verde, incluidos los 779 líneas de `controller.test.ts` del air hockey sin editar. `npx tsc --noEmit` limpio.
- [ ] **Step 6:** Commit `refactor: bucle anfitrión/invitado genérico; el air hockey lo usa`.

---

### Task 2: Física del fútbol sala — campo, movimiento, balón, posesión, goles, reloj

**Files:**
- Create: `src/games/futsal/config.ts`, `src/games/futsal/physics.ts`
- Test: `tests/games/futsal/physics.test.ts`, `tests/games/futsal/config.test.ts`

**Interfaces:**
- Produces (`config.ts`): `FIELD_W = 600`, `FIELD_H = 1000`, `GOAL_W = 180`, `PLAYER_R = 22`, `BALL_R = 10`, `KEEPER_R = 22`, `PLAYER_SPEED = 280` u/s (con balón `PLAYER_SPEED_BALL = 240`), `PLAYER_ACCEL = 2000` u/s², `BALL_MAX_SPEED = 1200`, `BALL_FRICTION_PER_S = 0.5`, `WALL_E = 0.75`, `TICK_HZ = 60`, `SUBSTEPS = 4`, `MATCH_MS = 180_000`, `GOAL_PAUSE_MS = 1500`, `START_PAUSE_MS = 1000`, `matchMs(): number` (como `winGoals()` del air hockey, con `localStorage['fs-match-ms']` solo en modo emuladores).
- Produces (`physics.ts`):

```ts
export type Vec = { x: number; y: number }
export type Body = Vec & { vx: number; vy: number }
export type Side = 'host' | 'guest'          // anfitrión defiende la portería de abajo (y = FIELD_H)
export type Player = Body & { fx: number; fy: number; state: 'free' | 'dribble' | 'steal' | 'stunned';
  stateMs: number; dribbleCd: number; stealCd: number; charge: number; charging: boolean }
export type Keeper = { x: number; vx: number }
export type PlayerInput = { mx: number; my: number; shoot: boolean; dribble: number; steal: number }
export type World = { tick: number; ball: Body; owner: Side | null; noTouch: Record<Side, number>;
  players: Record<Side, Player>; keepers: Record<Side, Keeper>; score: Record<Side, number>;
  clockMs: number; golden: boolean; pauseMs: number; kickoff: Side; over: Side | null;
  lastPresses: Record<Side, { dribble: number; steal: number }>; keeperLevel: KeeperLevel }
export type KeeperLevel = 'facil' | 'normal' | 'dificil'
export function initialWorld(level?: KeeperLevel): World
export function step(w: World, inputs: Record<Side, PlayerInput>, dt: number): { world: World; goal: Side | null }
```

`step` es puro: devuelve un mundo nuevo, no muta `w`. `dribble` / `steal` de la entrada son **contadores** de pulsaciones; una acción se dispara cuando el contador supera `lastPresses[side]`.

Reglas de esta tarea (las acciones son la Task 3, el portero la Task 4; aquí el portero aún no se mueve, pero ya bloquea):
- Movimiento: velocidad objetivo `(mx,my)` normalizado × velocidad máxima, con aceleración `PLAYER_ACCEL`; `fx,fy` = última dirección de movimiento no nula (inicial: hacia la portería rival). Jugadores dentro del campo; los dos jugadores se empujan (separación a partes iguales).
- Balón suelto: fricción, rebote en bandas con `WALL_E` salvo en la boca de gol, choque con porteros (círculo, restitución 0,6, velocidad de salida mínima 350 u/s alejándose de su portería), subpasos `SUBSTEPS`.
- Posesión: un jugador que toca el balón suelto (distancia < `PLAYER_R + BALL_R`) y no tiene `noTouch` > 0 lo controla; el balón va pegado delante (`pos + f·(PLAYER_R+BALL_R+2)`). Si lo tocan los dos a la vez, el más cercano.
- Gol: el centro del balón cruza la línea de gol entre postes (`|x − FIELD_W/2| < GOAL_W/2`). Suma al que ataca, pausa `GOAL_PAUSE_MS`, saque para el que lo encaja, posiciones iniciales.
- Reloj: `clockMs` baja solo con `pauseMs == 0`. A 0: si hay diferencia, `over` = el que va ganando; si empate, `golden = true` y el siguiente gol pone `over`.

- [ ] **Step 1: Tests** (`physics.test.ts`): `initialWorld` coloca a cada jugador en su mitad mirando a la portería rival y el balón en el centro con `owner null`; un jugador con `mx=1` alcanza `PLAYER_SPEED` y no sale del campo; balón a 1200 u/s contra la banda rebota y no la atraviesa; balón a 1200 u/s hacia la boca de gol con el portero apartado → `goal` = el atacante, marcador +1, `pauseMs = GOAL_PAUSE_MS`, `kickoff` = el que encaja; balón que entra rozando fuera del poste no es gol; tocar el balón suelto da la posesión y el balón queda delante; `step` no muta la entrada; el reloj no baja en pausa; `clockMs` a 0 con 1-0 → `over: 'host'`; con 1-1 → `golden: true`, `over: null`, y el siguiente gol termina; mismo mundo + mismas entradas → mismo resultado (determinismo). `config.test.ts`: `matchMs()` devuelve 180000 fuera de modo emuladores aunque haya `fs-match-ms`, y el override con emuladores.
- [ ] **Step 2:** `npx vitest run tests/games/futsal` → FAIL.
- [ ] **Step 3:** Implementar `config.ts` y `physics.ts`.
- [ ] **Step 4:** Tests verdes, `tsc` limpio.
- [ ] **Step 5:** Commit `feat(futsal): física del campo, balón, posesión, goles y reloj`.

---

### Task 3: Acciones — chute con carga, regate, robo y duelo

**Files:**
- Modify: `src/games/futsal/physics.ts`, `src/games/futsal/config.ts`
- Test: `tests/games/futsal/actions.test.ts`

**Interfaces:**
- Consumes: `World`, `PlayerInput`, `step` de la Task 2.
- Produces (`config.ts`): `CHARGE_MS = 1000`, `SHOT_MIN = 450`, `SHOT_MAX = 1100` u/s, `NO_TOUCH_MS = 250`, `DRIBBLE_MS = 250`, `DRIBBLE_SPEED = 1.8` (× velocidad con balón), `DRIBBLE_CD_MS = 2500`, `STEAL_MS = 200`, `STEAL_REACH = 30`, `STEAL_CD_MS = 800`, `STUN_MS = 600`.

Reglas:
- Chute: con posesión y `shoot` pulsado, `charging = true` y `charge` sube de 0 a 1 en `CHARGE_MS`. Al soltar: el balón sale en `(fx,fy)` a `SHOT_MIN + (SHOT_MAX − SHOT_MIN)·charge` (más la velocidad del jugador), `owner = null`, `noTouch[side] = NO_TOUCH_MS`, `charge = 0`. Si pierde el balón cargando, la carga se anula.
- Regate: solo con posesión y `dribbleCd == 0`. `state = 'dribble'` durante `DRIBBLE_MS`, se mueve en su dirección actual a `DRIBBLE_SPEED ×` la velocidad con balón, `dribbleCd = DRIBBLE_CD_MS`.
- Robo: solo sin posesión, `state !== 'stunned'` y `stealCd == 0`. `state = 'steal'` durante `STEAL_MS`, `stealCd = STEAL_CD_MS`. Mientras dure: si la distancia al poseedor es < `2·PLAYER_R + STEAL_REACH`: si el poseedor está en `'dribble'` → el robo falla y el defensor pasa a `'stunned'` `STUN_MS` (no se mueve ni actúa, frena a 0); si no → posesión para el defensor y `noTouch[rival] = NO_TOUCH_MS`.
- Una pulsación de regate o robo que no se puede usar (sin balón, en recarga…) se consume igualmente (no se guarda para luego).

- [ ] **Step 1: Tests:** carga a 500 ms → balón sale a ~775 u/s en la dirección de encare; carga máxima → ~1100; chute sin posesión no hace nada; tras chutar, el mismo jugador no recupera el balón en 250 ms; regate da `state 'dribble'`, se desplaza más rápido y no se repite hasta 2500 ms; robo en alcance quita el balón; robo fuera de alcance no; **robo contra regate activo → falla y defensor `stunned` 600 ms sin moverse**; un contador de pulsaciones que sube dos veces en un paso dispara una sola acción; mantener la entrada igual no repite la acción.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(futsal): chute con carga, regate, robo y duelo regate-robo`.

---

### Task 4: Portero automático

**Files:**
- Create: `src/games/futsal/keeper.ts`
- Modify: `src/games/futsal/physics.ts` (llama al portero en cada paso), `src/games/futsal/config.ts`
- Test: `tests/games/futsal/keeper.test.ts`

**Interfaces:**
- Produces: `KEEPER_LEVELS: Record<KeeperLevel, { speed: number; reactMs: number; errPx: number }>` = `facil {speed 170, reactMs 220, errPx 28}`, `normal {230, 150, 16}`, `dificil {300, 90, 6}`; `KEEPER_LINE = 34` (distancia de la línea de gol al centro del portero); `KEEPER_RANGE = GOAL_W/2 + 10` (cuánto se aleja del centro).
- `keeperTarget(w: World, side: Side, level: KeeperLevel): number` — x objetivo: la x del balón proyectada sobre su línea si el balón va hacia su portería, o la x del balón si no; con un retraso de `reactMs` (el mundo guarda un pequeño historial de posiciones del balón, `ballHist`, de como mucho 16 entradas, o equivalente determinista) y un error fijo `errPx` hacia el lado contrario a la proyección (determinista, sin `Math.random`).
- `stepKeeper(k: Keeper, target: number, speed: number, dt: number): Keeper`, acotado a `FIELD_W/2 ± KEEPER_RANGE`.

- [ ] **Step 1: Tests:** el portero sigue un balón lento y lo bloquea; un tiro a 1100 u/s al palo contrario con el portero en el otro palo entra en `facil` y `normal`; el mismo tiro centrado lo para en `dificil`; nunca sale de su rango; determinismo (dos ejecuciones iguales); `initialWorld('dificil').keeperLevel === 'dificil'`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`. Si los tiros de prueba no salen como se esperan, ajustar los valores de `KEEPER_LEVELS` (no los tests) y anotarlo en el informe.
- [ ] **Step 5:** Commit `feat(futsal): portero automático con tres niveles`.

---

### Task 5: Protocolo y controlador del fútbol sala

**Files:**
- Create: `src/games/futsal/protocol.ts`, `src/games/futsal/controller.ts`
- Test: `tests/games/futsal/protocol.test.ts`, `tests/games/futsal/controller.test.ts`

**Interfaces:**
- Consumes: `startHostGuest`, `HostGuestGame`, `HGView`, `Clock` (Task 1); `World`, `PlayerInput`, `step`, `initialWorld` (Tasks 2–4).
- Produces:

```ts
export type FsView = HGView<World>
/** `readInput` devuelve la entrada local ya con contadores (ver abajo). */
export function startFutsal(session: MatchSession, onFrame: (v: FsView) => void, clock?: Clock, opts?: { world?: World }): { ready(): void; stop(): void }
export function createInputReader(input: InputSource, flip: boolean): () => PlayerInput
```

- `createInputReader`: `mx = input.get('moveX')`, `my = input.get('moveY')`, `shoot = input.get('action1') > 0`; `dribble` y `steal` son contadores que suben en cada flanco de subida de `input.get('dribble')` / `input.get('steal')`. Si `flip` (invitado), `mx` y `my` cambian de signo: el invitado ve el campo girado 180°.
- `protocol.ts`: `inputWire` = `{mx, my (redondeados a 2 decimales y acotados a −1..1), sh: 0|1, dr, st}`; `parseInput` exige números finitos y contadores enteros seguros ≥ 0. `snapWire` = `tick, ball{x,y}, owner, players{host,guest: {x,y,fx,fy,s (estado), c (carga, 1 decimal), dc (dribbleCd)}}, keepers{host,guest: x}, score, clock (ms enteros), golden, pause, kick, over`, coordenadas a 1 decimal; `parseSnap` estricto (todo finito, estados del conjunto, `over`/`owner` en `null|'host'|'guest'`), velocidades a 0 al leer.
- `R` = `{ score: Record<Side, number>; clockMs: number; golden: boolean }`. `parseState`: goles enteros 0–99, `clockMs` entero en `[0, matchMs()]`, `golden` booleano y solo `true` si `clockMs === 0` y hay empate. `restoreState` pone marcador y reloj en un mundo recién nacido con `pauseMs = START_PAUSE_MS`. Clave de sessionStorage `fs`.
- `hostReceive` / `hostRemote`: el anfitrión usa la última entrada recibida del invitado (sin suavizado; los contadores ya no pierden pulsaciones). Una entrada con contadores menores que los vistos (invitado recargado) se acepta tal cual: `step` solo compara crecimiento con `lastPresses`, así que al recargar el invitado manda contadores desde 0 → hay que **rebasar**: el adaptador guarda el desplazamiento para que lo que llega a `step` siga creciendo.
- `guestView` (predicción): el jugador propio se integra en local con la misma función de movimiento de `physics.ts` (exportarla como `movePlayer(p, input, dt, withBall)`) desde su posición predicha, y se corrige hacia la posición de la última instantánea (`latest`) un 15 % por tick; si el error pasa de 120 u, salta a ella. Si el balón es mío en la instantánea, se dibuja pegado delante del jugador predicho. El resto (rival, porteros, balón suelto, reloj) sale de la instantánea interpolada.
- La opción de reto `session.options.keeper` elige el nivel del portero (valor desconocido → `normal`).

- [ ] **Step 1: Tests de protocolo:** ida y vuelta `snapWire`→`parseSnap`; rechazo de NaN, de estados desconocidos, de `seq` negativo, de contadores no enteros; `parseState` rechaza `clockMs` mayor que `matchMs()`, goles negativos y `golden` sin empate.
- [ ] **Step 2: Tests de controlador** (mismo andamiaje que el test del air hockey: `fakeClock`, `createLocalSession`, `transport` p2p/relé): el invitado se mueve y el anfitrión lo ve; una pulsación de robo de un solo tick del invitado llega y se aplica también en relé; el invitado ve su campo girado (pulsar «arriba» le acerca a la portería rival); recarga del anfitrión a mitad: marcador y reloj se conservan; un `resume` con más tiempo del que había o en una partida nueva se ignora; el reloj a 0 con empate no termina; final → `finish({winner, score:'2-1'})` en los dos lados con el marcador del anfitrión primero; `keeper: 'dificil'` llega al mundo.
- [ ] **Step 3:** FAIL. **Step 4:** Implementar. **Step 5:** verde + `tsc`.
- [ ] **Step 6:** Commit `feat(futsal): protocolo, controlador y predicción del jugador propio`.

---

### Task 6: Controles táctiles

**Files:**
- Create: `src/games/futsal/touch.ts`
- Test: `tests/games/futsal/touch.test.ts`

**Interfaces:**
- Produces:

```ts
export type TouchPad = InputSource & { el: HTMLElement }
/** Joystick a la izquierda; botones «Chutar» (mantener para cargar), «Regate» y «Robar» a la derecha. */
export function createTouchPad(): TouchPad
/** Suma dos fuentes: ejes sumados y acotados a −1..1, botones con OR. aim/hasPointer de `a`. */
export function mergeInputs(a: InputSource, b: InputSource): InputSource
```

- Pointer events con `setPointerCapture`; el joystick da `moveX/moveY` en −1..1 (radio 48 px, zona muerta 0,15). Botones con `touch-action: none`, ≥ 44 px (los de acción 64 px), `aria-label` en español. `Chutar` → `action1`, `Regate` → `dribble`, `Robar` → `steal`.
- El pad se muestra solo con `(pointer: coarse)` (CSS en `futsal.css`, Task 7); en escritorio se juega con teclado: WASD/flechas, Espacio chutar, Shift regate, Q robar (ya mapeados en `src/input/keyboard-mouse.ts`).

- [ ] **Step 1: Tests** (jsdom, `PointerEvent` sintético): arrastrar el joystick 48 px a la derecha → `moveX` 1, `moveY` 0; soltar → 0; dentro de la zona muerta → 0; mantener «Chutar» → `action1` 1 y al soltar 0; `pointercancel` suelta; `mergeInputs` acota la suma y hace OR de botones; `destroy` quita los listeners.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde.
- [ ] **Step 5:** Commit `feat(futsal): joystick y botones táctiles`.

---

### Task 7: Dibujo, módulo, opciones y banco de pruebas

**Files:**
- Create: `src/games/futsal/render.ts`, `src/games/futsal/index.ts`, `src/games/futsal/futsal.css`, `src/games/futsal/dev.ts`, `dev/futsal.html`
- Modify: `src/games/registry.ts`, `vite.config.ts`
- Test: `tests/games/futsal/module.test.ts`, `tests/games/futsal/render.test.ts`

**Interfaces:**
- Consumes: `startFutsal`, `FsView`, `createTouchPad`, `mergeInputs`.
- Produces: `futsalModule: GameModule = { id: 'futsal', name: 'Fútbol sala', mode: 'realtime', options: [{ key: 'keeper', label: 'Porteros', choices: [{value:'facil',label:'Fáciles'},{value:'normal',label:'Normales'},{value:'dificil',label:'Difíciles'}] }], preload, mount }`; `createPitchRenderer(Phaser, parent, mySide, onReady): { draw(v: FsView): void; destroy(): void }`.

- Igual que `airhockey/index.ts`: DOM con marcador (yo primero), reloj `m:ss` (con «GOL DE ORO» cuando `golden`), «Esperando al rival…», «Cargando el campo…», mensaje si Phaser no carga; `controller.ready()` al dibujar la escena; `data-transport` solo con emuladores; `destroy` idempotente que para el controlador, el pad y Phaser.
- El pad táctil se crea en `mount`, se añade al DOM y la sesión que recibe el controlador usa `mergeInputs(session.input, pad)`.
- Dibujo (el invitado ve el campo girado 180°, como el air hockey): parqué de fútbol sala (verde/azul con líneas blancas, área, círculo central), porterías, jugadores como círculos con su color (yo y rival distintos) y una marca de dirección, porteros en otro color, balón blanco con sombra, barra de carga junto al jugador que carga, anillo de recarga del regate en el jugador propio, efecto visible de «descolocado» (estrellas o parpadeo) y de regate (estela).
- `options` se ofrece ya en el reto (lo lee `outgoing-challenge.ts`); comprobar que la regla de Firestore acepta `options.keeper` (mapa ≤ 10 claves: sí).
- Banco `dev/futsal.html` + `dev.ts` con `createLocalSession` (dos campos lado a lado, como el del air hockey), y entrada `futsal` en `vite.config.ts`.

- [ ] **Step 1: Tests de módulo** (Phaser y render simulados como en `tests/games/airhockey/module.test.ts`): registrado como juego realtime con la opción `keeper`; marcador «0 – 0» con mi nombre primero; reloj «3:00» y «GOL DE ORO»; «Esperando al rival…» según `waiting`; el pad táctil está en el DOM y sus botones tienen `aria-label`; `destroy` dos veces no falla y quita el DOM. `render.test.ts`: el módulo exporta `createPitchRenderer`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** `npm test` verde, `npx tsc --noEmit` limpio, `npm run build` con Phaser en chunk aparte.
- [ ] **Step 5:** Captura (Playwright, deviceScaleFactor 1, para mí) del banco `dev/futsal.html` en escritorio y en móvil (iPhone 13) comprobando que se ve el campo, el pad solo en móvil y nada se sale de la pantalla.
- [ ] **Step 6:** Commit `feat(futsal): dibujo con Phaser, módulo, opción de porteros y banco de pruebas`.

---

### Task 8: e2e entre dos navegadores

**Files:**
- Create: `e2e/futsal.e2e.mjs`

- Mismo andamiaje que `e2e/airhockey.e2e.mjs` (vite dev propio con emuladores, siembra, correos ficticios `ana@example.com` / `bea@example.com`, capturas a `e2e/shots/` a deviceScaleFactor 2).
- Pasos: (1) Ana reta a Bea al fútbol sala con «Porteros: Fáciles», ambas llegan al campo, `data-transport` p2p; (2) con `fs-match-ms` = 8000, Ana mueve con el teclado hacia el balón, chuta hacia la portería rival y el partido acaba con el resultado en las dos pantallas y el ELO actualizado (si no marca nadie en 8 s, gol de oro: seguir intentándolo hasta 30 s); (3) lo mismo con `net-force-relay` en las dos → `data-transport` relay; (4) Bea cierra la pestaña a mitad → Ana ve «Esperando al rival…»; (5) móvil (iPhone 13) para Bea: el pad táctil se ve y mover el joystick mueve su jugador.
- [ ] **Step 1:** Escribir el e2e. **Step 2:** `npx firebase emulators:exec --only auth,firestore,database "node e2e/futsal.e2e.mjs"` → 5/5. Repetir `e2e/airhockey.e2e.mjs` → 4/4 (la refactorización de la Task 1 no lo rompe).
- [ ] **Step 3:** Mirar las capturas.
- [ ] **Step 4:** Commit `test(futsal): e2e de partido entre dos navegadores`.
