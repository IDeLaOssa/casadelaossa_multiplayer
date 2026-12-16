# Fase 3a — Fútbol sala: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fútbol sala 1v1 jugable en tiempo real entre dos navegadores: un jugador por bando, porteros automáticos, chute con carga, regate, robo, 3 minutos y gol de oro.

**Architecture:** Mismo esquema que el air hockey tras el arreglo del lag (`src/games/airhockey/controller.ts`, PR #5): cada lado simula su jugador y su portero y decide sus propios toques; el balón lo simula su dueño (quien lo lleva o, suelto, el lado en cuya mitad está) con traspasos `hseq`; el anfitrión lleva reloj, marcador y final. La física es pura y determinista (`physics.ts`, `keeper.ts`); Phaser solo dibuja.

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Phaser 3.90 (carga diferida, solo dibuja), Firebase (canal realtime ya existente).

**Spec:** `docs/superpowers/specs/2026-12-15-minijuegos-design.md` (§5.3 red, §9.2 fútbol sala). Patrón de referencia: `src/games/airhockey/*` y `docs/superpowers/plans/2026-12-17-fase-2-air-hockey.md`.

## Global Constraints

- Partido de 3 minutos de juego (el reloj se para durante las pausas de gol y de saque). Empate al acabar → gol de oro: el siguiente gol gana.
- Un jugador por bando + portero automático de tamaño normal en cada portería; se mueve por la línea siguiendo el balón con reflejos limitados. Dificultad ajustable: opción de reto `keeper` con valores `facil` / `normal` / `dificil` (por defecto `normal`), etiqueta «Porteros».
- Acciones: mover, chutar con carga de potencia, regate (recarga 2,5 s), robar. Regate activo + intento de robo → el robo falla y el defensor queda descolocado 600 ms.
- Bucle a 60 Hz en los dos lados; estado (`st`) 30/s en p2p y 15/s en relé; jugador rival interpolado (50 ms p2p, 100 ms relé); el propio jugador sin retraso. Cada lado es autoritativo de su jugador, su portero y el balón cuando es su dueño (ver Task 4). Lección del air hockey: en la vista de cada jugador, el balón nunca atraviesa a su propio jugador por el lag.
- `session.finish({ winner, score: "golesAnfitrión-golesInvitado" })`, con anfitrión = `players[0]` (formato que valida `src/ui/screens/match.ts`).
- Textos de la interfaz en español. Tests y e2e solo con nombres y correos ficticios (`@example.com`).
- Phaser solo dibuja y va en su propio chunk (`import('phaser')` diferido).
- Modo e2e (solo con `VITE_USE_EMULATORS === 'true'`): `localStorage['fs-match-ms']` acorta el partido; `.fs-root[data-transport]` expone el transporte; `net-force-relay` ya existe.
- Mensajes de commit en español, terminando con las líneas `Co-Authored-By` / `Claude-Session` de la sesión.

## Review Focus

1. Lag alto (relé, 150 ms): el balón no atraviesa a mi jugador en mi pantalla, y un robo o un toque que vi en mi pantalla no se deshace sin motivo (solo si el rival lo tocó antes).
2. Recarga del anfitrión a mitad de partido: el marcador **y el reloj** sobreviven (sessionStorage + `resume`), y un invitado no puede inflar ni el marcador ni el tiempo.
3. Final con empate: el reloj llega a 0 con empate → gol de oro, sin acabar ni con 0-0; el partido no termina hasta el gol.
4. En el móvil se puede jugar sin teclado: joystick y botones táctiles de ≥ 44 px, sin que el navegador haga scroll ni zoom al tocar.
5. Balón que entra por la esquina o rozando el poste: no atraviesa paredes ni porteros a velocidad máxima (subpasos), y un gol cuenta solo si el balón cruza la línea entre postes.

---

## Mapa de ficheros

- `src/games/futsal/config.ts` — constantes y `matchMs()`.
- `src/games/futsal/physics.ts` — mundo, movimiento, balón, posesión, goles, reloj, acciones; `movePlayer` y `drift` exportados.
- `src/games/futsal/keeper.ts` — IA del portero.
- `src/games/futsal/protocol.ts` — mensajes, `parseMsg`.
- `src/games/futsal/controller.ts` — autoridad repartida, traspasos, latencia, lectura de entrada.
- `src/games/futsal/touch.ts` — joystick y botones táctiles, `mergeInputs`.
- `src/games/futsal/render.ts`, `index.ts`, `futsal.css`, `dev.ts`, `dev/futsal.html` — dibujo, módulo y banco de pruebas.
- `src/games/registry.ts`, `vite.config.ts` — alta del juego y de la página dev.
- Tests en `tests/games/futsal/`; e2e en `e2e/futsal.e2e.mjs`.

---

### Task 1: Física del fútbol sala — campo, movimiento, balón, posesión, goles, reloj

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

Exportar también `movePlayer(p: Player, input: PlayerInput, dt: number, withBall: boolean): Player` (el movimiento de un jugador, sin balón ni choques) y `drift(ball: Body, dt: number, bodies: { x: number; y: number; r: number }[]): Body` (balón suelto: fricción, bandas, porteros/jugadores dados como obstáculos, subpasos), que el controlador usa para estimar el balón que no simula.

`step` es puro: devuelve un mundo nuevo, no muta `w`. `dribble` / `steal` de la entrada son **contadores** de pulsaciones; una acción se dispara cuando el contador supera `lastPresses[side]`.

Reglas de esta tarea (las acciones son la Task 2, el portero la Task 3; aquí el portero aún no se mueve, pero ya bloquea):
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

### Task 2: Acciones — chute con carga, regate, robo y duelo

**Files:**
- Modify: `src/games/futsal/physics.ts`, `src/games/futsal/config.ts`
- Test: `tests/games/futsal/actions.test.ts`

**Interfaces:**
- Consumes: `World`, `PlayerInput`, `step` de la Task 1.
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

### Task 3: Portero automático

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

### Task 4: Protocolo y controlador del fútbol sala (autoridad repartida)

**Files:**
- Create: `src/games/futsal/protocol.ts`, `src/games/futsal/controller.ts`
- Test: `tests/games/futsal/protocol.test.ts`, `tests/games/futsal/controller.test.ts`

**Interfaces:**
- Consumes: `World`, `PlayerInput`, `step`, `initialWorld`, `movePlayer` de las Tasks 1–3 (exportar `movePlayer(p: Player, input: PlayerInput, dt: number, withBall: boolean): Player` desde `physics.ts` si aún no lo está).
- Produces:

```ts
export type FsView = { world: World; mySide: Side; waiting: boolean; transport: 'p2p' | 'relay' | 'store'; rttMs: number | null }
export type Clock = { now(): number; every(ms: number, fn: () => void): () => void }
export function startFutsal(session: MatchSession, onFrame: (v: FsView) => void, clock?: Clock, opts?: { world?: World }): { ready(): void; stop(): void }
export function createInputReader(input: InputSource, flip: boolean): () => PlayerInput
```

**Lección del air hockey (vinculante):** con un anfitrión que lo simula todo, el invitado ve el balón atravesar a su jugador por el lag. Aquí **cada lado es autoritativo de lo suyo y decide sus propios toques**; el patrón a copiar es `src/games/airhockey/controller.ts` (autoridad por mitades, `hseq` + `own`, traspaso repetido hasta confirmarse con `age`, latencia por `hi`/`ho`, estimación que choca con mis cuerpos, corrección arrastrada sin saltos, goles del invitado con `g` deduplicados por el anfitrión, pendientes en sessionStorage, `ready()`, espera, pestaña oculta, `epoch` + `resume`, instantáneas finales). Se copian esos patrones; no se refactoriza el air hockey.

Reparto de autoridad:
- **Mi jugador:** siempre lo simulo yo con mi entrada, sin retraso, y mando su estado completo (`x, y, vx, vy, fx, fy, state, stateMs, charge, dribbleCd, stealCd`). El jugador rival lo dibujo interpolado (50 ms p2p, 100 ms relé) y, para chocar o tocar, uso su última posición conocida.
- **Mi portero** (el que defiende mi portería, que está en mi mitad): lo simulo yo.
- **Balón:** dueño = quien lo tiene en posesión; suelto, el lado en cuya mitad está (como el disco). Mismo `hseq` + `own` del air hockey: gana el estado con mayor `hseq`; el dueño simula el balón (y lo lleva pegado si es suyo); el que no es dueño lo estima con `drift` chocando con **sus** cuerpos (su jugador, su portero).
- **Toques del que no es dueño** (el balón suelto está en la mitad rival y mi jugador lo alcanza en mi vista): lo tomo yo al instante (optimista) y mando `grab {hseq, at}`; el dueño lo acepta si su `hseq` no ha cambiado y la distancia entre mi última posición conocida y el balón es < `PLAYER_R + BALL_R + 40 + latencia·PLAYER_SPEED`; al aceptar hace el traspaso (`hseq+1`, `own = yo`). Si lo rechaza (otro `hseq`), mi vista vuelve al estado del dueño arrastrando la corrección.
- **Robo:** decide la víctima (el dueño del balón). El atacante entra en `'steal'` en local y manda `steal {at}`; el dueño comprueba con la posición conocida del atacante y la misma tolerancia: si él estaba en `'dribble'` en ese instante (su reloj − latencia) → rechazado, y manda `stun {n}` (contador) para que el atacante quede `'stunned'` `STUN_MS` en su lado; si no → traspaso del balón al atacante.
- **Chute:** lo decide el dueño (siempre es mi jugador quien chuta su propio balón): balón suelto con la velocidad calculada; el traspaso por mitad sigue la regla del disco.
- **Goles:** los detecta el dueño del balón en ese momento. El anfitrión suma los suyos; el invitado manda `g` (contador desde `Date.now()`, pendiente en sessionStorage `fs-pg:{matchId}`) y el anfitrión lo cuenta una vez (`lastGuestGoal`). Tras un gol, saca el que encaja: el balón pasa a su lado en el centro de su mitad con `pauseMs = GOAL_PAUSE_MS`; el anfitrión manda el saque con `hseq` mayor.
- **Reloj, marcador, `golden`, `over`:** los lleva el anfitrión (reloj parado durante las pausas) y los manda en su `st`. El final lo decide el anfitrión; instantáneas finales reenviadas; el invitado termina al ver `over`.

Mensajes (`protocol.ts`, `parseMsg` estricto, números finitos, coordenadas y velocidades a 1 decimal):
- `st`, de cada lado cada `{p2p: 2, relay: 4, store: 4}` ticks; traspaso, toque, robo y gol propio en el acto: `{ t:'st', seq, pl: <mi jugador>, kx: <x de mi portero>, hseq, own, b?: {x,y,vx,vy}, age? }`. El anfitrión añade `epoch, score, clock, golden, pause, over`; el invitado añade `g?`.
- `grab {hseq, at}`, `steal {at}`, `stun {n}`, `hi {ts}`, `ho {ts}`, `resume {score, clockMs, golden}`.
- `resume`: válido solo como en el air hockey (marca `fs-live:{matchId}` y sin estado guardado `fs-score:{matchId}`); goles enteros 0–99, `clockMs` entero en `[0, matchMs()]`, `golden` solo con empate y `clockMs === 0`.

Otros:
- `createInputReader`: `mx = input.get('moveX')`, `my = input.get('moveY')`, `shoot = input.get('action1') > 0`; `dribble` / `steal` son contadores que suben en cada flanco de subida. Si `flip` (invitado), `mx` y `my` cambian de signo (ve el campo girado 180°). Como cada lado simula su propio jugador, las pulsaciones nunca viajan por la red.
- La opción `session.options.keeper` fija el nivel del portero (desconocido → `normal`); cada lado simula su portero con ese nivel.

- [ ] **Step 1: Tests de protocolo:** ida y vuelta de cada mensaje; rechazo de NaN, estados desconocidos, `own` desconocido, `hseq`/`seq` negativos, `age` sin `b`; `resume` con `clockMs > matchMs()`, goles negativos o `golden` sin empate.
- [ ] **Step 2: Tests de controlador** (andamiaje de `tests/games/airhockey/controller.test.ts`: reloj falso, `createLocalSession({sync:true})`, red de pruebas con latencia `L` y `drop`):
  - `con 150 ms de lag por relé, el invitado toca el balón suelto que viene hacia él y en su vista nunca lo atraviesa` (distancia mínima balón–jugador ≥ `PLAYER_R + BALL_R − 2` en la vista del invitado, sin saltos del balón dibujado > 40 u por frame).
  - `el invitado regatea y el robo del anfitrión falla: el anfitrión queda descolocado` y `sin regate, el robo del invitado quita el balón al anfitrión`, ambos con 150 ms de lag.
  - `grab rechazado (el anfitrión tocó antes): la vista del invitado vuelve sin saltos`.
  - `traspaso perdido: se repite hasta confirmarse`.
  - `gol en la portería de arriba con lag: cuenta una vez y el invitado lo ve al instante`; `sobrevive a una recarga del invitado`.
  - `el invitado ve su campo girado` (pulsar «arriba» le acerca a la portería rival).
  - `recarga del anfitrión a mitad: marcador y reloj se conservan`; `un resume con más tiempo del que había o en una partida nueva se ignora`.
  - `el reloj a 0 con empate no termina; el siguiente gol sí` (`golden`).
  - `final → finish({winner, score:'2-1'}) en los dos lados con el marcador del anfitrión primero`.
  - `keeper: 'dificil' llega a los dos porteros`.
  - Una prueba larga aleatoria de 60 s por relé con 150 ms de lag y 20 % de pérdida: nunca dos dueños del balón más de 500 ms seguidos, marcador igual en los dos lados al final, sin congelarse.
- [ ] **Step 3:** FAIL. **Step 4:** Implementar. **Step 5:** verde + `tsc`.
- [ ] **Step 6:** Commit `feat(futsal): protocolo y controlador con autoridad repartida`.

---

### Task 5: Controles táctiles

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
- El pad se muestra solo con `(pointer: coarse)` (CSS en `futsal.css`, Task 6); en escritorio se juega con teclado: WASD/flechas, Espacio chutar, Shift regate, Q robar (ya mapeados en `src/input/keyboard-mouse.ts`).

- [ ] **Step 1: Tests** (jsdom, `PointerEvent` sintético): arrastrar el joystick 48 px a la derecha → `moveX` 1, `moveY` 0; soltar → 0; dentro de la zona muerta → 0; mantener «Chutar» → `action1` 1 y al soltar 0; `pointercancel` suelta; `mergeInputs` acota la suma y hace OR de botones; `destroy` quita los listeners.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde.
- [ ] **Step 5:** Commit `feat(futsal): joystick y botones táctiles`.

---

### Task 6: Dibujo, módulo, opciones y banco de pruebas

**Files:**
- Create: `src/games/futsal/render.ts`, `src/games/futsal/index.ts`, `src/games/futsal/futsal.css`, `src/games/futsal/dev.ts`, `dev/futsal.html`
- Modify: `src/games/registry.ts`, `vite.config.ts`
- Test: `tests/games/futsal/module.test.ts`, `tests/games/futsal/render.test.ts`

**Interfaces:**
- Consumes: `startFutsal`, `FsView`, `createTouchPad`, `mergeInputs`.
- Produces: `futsalModule: GameModule = { id: 'futsal', name: 'Fútbol sala', mode: 'realtime', options: [{ key: 'keeper', label: 'Porteros', choices: [{value:'facil',label:'Fáciles'},{value:'normal',label:'Normales'},{value:'dificil',label:'Difíciles'}] }], preload, mount }`; `createPitchRenderer(Phaser, parent, mySide, onReady): { draw(v: FsView): void; destroy(): void }`.

- Igual que `airhockey/index.ts` (incluido el indicador de conexión «Directa · 40 ms» / «Relé · 280 ms» a partir de `rttMs`, si el air hockey ya lo tiene en main: reutilizar su estilo): DOM con marcador (yo primero), reloj `m:ss` (con «GOL DE ORO» cuando `golden`), «Esperando al rival…», «Cargando el campo…», mensaje si Phaser no carga; `controller.ready()` al dibujar la escena; `data-transport` solo con emuladores; `destroy` idempotente que para el controlador, el pad y Phaser.
- El pad táctil se crea en `mount`, se añade al DOM y la sesión que recibe el controlador usa `mergeInputs(session.input, pad)`.
- Dibujo (el invitado ve el campo girado 180°, como el air hockey): parqué de fútbol sala (verde/azul con líneas blancas, área, círculo central), porterías, jugadores como círculos con su color (yo y rival distintos) y una marca de dirección, porteros en otro color, balón blanco con sombra, barra de carga junto al jugador que carga, anillo de recarga del regate en el jugador propio, efecto visible de «descolocado» (estrellas o parpadeo) y de regate (estela).
- `options` se ofrece ya en el reto (lo lee `outgoing-challenge.ts`); comprobar que la regla de Firestore acepta `options.keeper` (mapa ≤ 10 claves: sí).
- Banco `dev/futsal.html` + `dev.ts` con `createLocalSession` (dos campos lado a lado, como el del air hockey), y entrada `futsal` en `vite.config.ts`.

- [ ] **Step 1: Tests de módulo** (Phaser y render simulados como en `tests/games/airhockey/module.test.ts`): registrado como juego realtime con la opción `keeper`; marcador «0 – 0» con mi nombre primero; reloj «3:00» y «GOL DE ORO»; «Esperando al rival…» según `waiting`; el pad táctil está en el DOM y sus botones tienen `aria-label`; `destroy` dos veces no falla y quita el DOM. `render.test.ts`: el módulo exporta `createPitchRenderer`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** `npm test` verde, `npx tsc --noEmit` limpio, `npm run build` con Phaser en chunk aparte.
- [ ] **Step 5:** Captura (Playwright, deviceScaleFactor 1, para mí) del banco `dev/futsal.html` en escritorio y en móvil (iPhone 13) comprobando que se ve el campo, el pad solo en móvil y nada se sale de la pantalla.
- [ ] **Step 6:** Commit `feat(futsal): dibujo con Phaser, módulo, opción de porteros y banco de pruebas`.

---

### Task 7: e2e entre dos navegadores

**Files:**
- Create: `e2e/futsal.e2e.mjs`

- Mismo andamiaje que `e2e/airhockey.e2e.mjs` (vite dev propio con emuladores, siembra, correos ficticios `ana@example.com` / `bea@example.com`, capturas a `e2e/shots/` a deviceScaleFactor 2).
- Pasos: (1) Ana reta a Bea al fútbol sala con «Porteros: Fáciles», ambas llegan al campo, `data-transport` p2p; (2) con `fs-match-ms` = 8000, Ana mueve con el teclado hacia el balón, chuta hacia la portería rival y el partido acaba con el resultado en las dos pantallas y el ELO actualizado (si no marca nadie en 8 s, gol de oro: seguir intentándolo hasta 30 s); (3) lo mismo con `net-force-relay` en las dos → `data-transport` relay; (4) Bea cierra la pestaña a mitad → Ana ve «Esperando al rival…»; (5) móvil (iPhone 13) para Bea: el pad táctil se ve y mover el joystick mueve su jugador.
- [ ] **Step 1:** Escribir el e2e. **Step 2:** `npx firebase emulators:exec --only auth,firestore,database "node e2e/futsal.e2e.mjs"` → 5/5. Repetir `e2e/airhockey.e2e.mjs` → 4/4 .
- [ ] **Step 3:** Mirar las capturas.
- [ ] **Step 4:** Commit `test(futsal): e2e de partido entre dos navegadores`.
