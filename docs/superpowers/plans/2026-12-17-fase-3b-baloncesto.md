# Fase 3b — Baloncesto 1v1: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Baloncesto 1v1 en media pista vista desde arriba, jugable en tiempo real entre dos navegadores: tiro con medidor, crossover, robo, tapón, canastas de 2 y 3, a 21 o 3 minutos con canasta de oro.

**Architecture:** Calcado del fútbol sala (`src/games/futsal/*`, PR #7–#10): física pura y determinista, Phaser solo dibuja; cada lado simula su jugador y decide sus propios toques; el balón lo simula su dueño con traspasos `hseq` + `own`; el anfitrión lleva reloj, marcador y final. Las piezas que el fútbol y el baloncesto usan igual se mueven a `src/games/court/`.

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Phaser 3.90 (chunk diferido, solo dibuja), Firebase (canal realtime existente).

**Spec:** `docs/superpowers/specs/2026-12-17-baloncesto-design.md` (y §9.3 de `2026-12-15-minijuegos-design.md`). Patrón de referencia: `src/games/futsal/*` y `docs/superpowers/plans/2026-12-17-fase-3a-futbol-sala.md`.

## Global Constraints

- Partido de 3 minutos (reloj parado en las pausas) **o a 21 puntos**, lo que antes ocurra. Reloj a 0 con empate → canasta de oro: la siguiente canasta gana.
- Canasta de 2 dentro de la línea de 3, de 3 fuera, según la posición del tirador **al soltar**.
- Media pista horizontal, canasta a la derecha; los dos ven la pista igual (sin giro por lado). Tú amarillo, rival rojo, avatares con la animación de carrera.
- Controles: mover WASD/flechas; **Espacio** tirar (mantener: medidor de aguja; soltar en la franja verde = entra); **Shift** crossover (recarga 2,5 s; duelo con el robo como en el fútbol, descolocado 600 ms); **Q** robar, que **tapona** si el rival está tirando cerca. Móvil: joystick + botones «Tirar», «Crossover», «Robar» (muestra «Tapón» cuando aplica).
- Tras canasta saca el que la encajó desde el punto de saque. Tras rebote defensivo, robo o tapón recuperado por el defensor: hay que sacar el balón fuera de la línea de 3 antes de poder tirar (aviso «Saca de la línea de 3»).
- Red «quien toca decide»: el tiro lo decide quien tira; el tapón, quien tapona; el balón suelto, quien lo toca primero. El anfitrión es la autoridad de reloj, marcador y final.
- Bucle a 60 Hz; `st` 30/s en p2p y 15/s en relé; rival interpolado (50/100 ms).
- `session.finish({ winner, score: "ptsAnfitrión-ptsInvitado" })`.
- Sin opciones de reto. No romper el fútbol sala: sus tests y su e2e siguen pasando.
- Modo e2e (solo `VITE_USE_EMULATORS === 'true'`): `localStorage['bc-match-ms']` acorta el partido; `.bc-root[data-transport]` y `window.__bcView`.
- Textos en español; tests con nombres y correos ficticios. Commits en español con las líneas `Co-Authored-By` / `Claude-Session` de la sesión.

## Review Focus

1. Tiro con lag (relé, 150 ms): los dos ven el mismo resultado (entra o no) y la canasta se suma una sola vez, aunque el `st` del tiro se pierda o el invitado recargue a mitad del vuelo. → test en Task 4.
2. Tapón que llega tarde por lag: si llega fuera de la ventana, no anula una canasta ya decidida; si llega a tiempo, nadie ve sumar puntos. → test en Task 4.
3. Saque de la línea de 3: tras rebote defensivo no se puede tirar dentro hasta salir; tras rebote ofensivo sí; tras canasta el que saca ya está fuera. → test en Task 2.
4. Llegar a 21 con un triple desde 19 o 20 termina el partido (≥ 21, no exactamente 21); con canasta de oro termina la siguiente canasta. → test en Task 4.
5. Refactor común: el fútbol se ve y se juega igual (pad, animación, reloj, indicador) tras mover piezas a `court/`. → Task 1 (tests del fútbol en verde + e2e del fútbol).

---

## Mapa de ficheros

- `src/games/court/` — común: `touch.ts` (pad), `anim.ts`, `avatars.ts` (texturas de avatar), `hud.ts` (reloj e indicador de conexión), `court.css` (estilos del pad).
- `src/games/basketball/config.ts` — constantes, geometría de la pista y `matchMs()`.
- `src/games/basketball/types.ts`, `physics.ts` — mundo, movimiento, balón con altura, posesión, crossover/robo, regla de sacar.
- `src/games/basketball/shot.ts` — medidor, franja verde, puntos, vuelo y rebote en el aro.
- `src/games/basketball/protocol.ts`, `controller.ts`, `roles.ts`, `store.ts`, `input.ts` — red con autoridad repartida.
- `src/games/basketball/render.ts`, `index.ts`, `basketball.css`, `dev.ts`, `dev/basketball.html` — dibujo, módulo y banco de pruebas.
- `src/games/registry.ts`, `vite.config.ts` — alta del juego y de la página dev. (Catálogo e icono ya existen.)
- Tests en `tests/games/court/` y `tests/games/basketball/`; e2e en `e2e/basketball.e2e.mjs`.

---

### Task 1: Piezas comunes en `src/games/court/`

**Files:**
- Create: `src/games/court/touch.ts`, `anim.ts`, `avatars.ts`, `hud.ts`, `court.css`
- Modify: `src/games/futsal/index.ts`, `render.ts`, `futsal.css`, `e2e/futsal.e2e.mjs`; borrar `src/games/futsal/touch.ts` y `anim.ts`
- Test: mover `tests/games/futsal/touch.test.ts` y `anim.test.ts` a `tests/games/court/`; `tests/games/court/hud.test.ts`

**Interfaces (Produces):**

```ts
// touch.ts — clases genéricas ct-* (ct-touchpad, ct-stick, ct-stick-base, ct-stick-knob, ct-actions, ct-btn, ct-btn-action1, ct-btn-dribble, ct-btn-steal, ct-pressed)
export type PadLabels = { action1: string; dribble: string; steal: string }
export type TouchPad = InputSource & { el: HTMLElement; setLabel(a: 'action1' | 'dribble' | 'steal', text: string): void }
export function createTouchPad(labels: PadLabels): TouchPad
export function mergeInputs(a: InputSource, b: InputSource): InputSource
// anim.ts — igual que el actual de futsal (createStrideAnimator, FRAMES, POSES, Frame, KICK_MS…)
// avatars.ts
export type Team = 'mine' | 'rival'
export function defaultAvatar(team: Team): Avatar
export function avatarCanvas(avatar: Avatar, opts?: { gloves?: boolean; pose?: AvatarPose; px?: number }): HTMLCanvasElement
// hud.ts
export function formatClock(ms: number): string
export function netText(transport: 'p2p' | 'relay' | 'store', route: 'direct' | 'turn' | null, rttMs: number | null): string // «Directa · 40 ms», «TURN · …», «Relé · —»
export function netLevel(rttMs: number | null): 'ok' | 'warn' | 'bad' // warn ≥ 120, bad ≥ 250
```

- [ ] **Step 1:** Mover los tests del pad y de la animación a `tests/games/court/` apuntando a los nuevos módulos; el del pad pasa a usar `createTouchPad({action1:'Chutar', dribble:'Regate', steal:'Robar'})` y añade `setLabel('steal','Tapón') cambia el texto y el aria-label del botón`. Nuevo `hud.test.ts`: `formatClock(180000) === '3:00'`, `formatClock(59001) === '1:00'`; `netText('p2p','turn',40) === 'TURN · 40 ms'`; `netText('relay',null,null) === 'Relé · —'`; `netLevel(119)==='ok'`, `netLevel(120)==='warn'`, `netLevel(250)==='bad'`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Mover el código; los estilos del pad pasan de `futsal.css` a `court.css` con las clases `ct-*` (el `--fs-reserve` y la colocación siguen en `futsal.css`). El fútbol importa de `court/` y sus `defaultAvatar`/`keeperAvatar` usan `court/avatars.ts`. La e2e del fútbol pasa a los selectores `ct-*`.
- [ ] **Step 4:** `npx vitest run` y `npx tsc --noEmit` en verde (todo el fútbol incluido). Si hay emuladores disponibles, `e2e/futsal.e2e.mjs` (el bot es inestable a ~14 fps en la nube: basta un paso por WebRTC en verde).
- [ ] **Step 5:** Commit `refactor(court): piezas comunes del fútbol y el baloncesto`.

---

### Task 2: Física del baloncesto — pista, movimiento, posesión, crossover/robo, regla de sacar

**Files:**
- Create: `src/games/basketball/config.ts`, `types.ts`, `physics.ts`
- Test: `tests/games/basketball/physics.test.ts`

**Constantes (`config.ts`, iniciales):** `COURT_W = 1000` (x, hacia la canasta), `COURT_H = 700`; `RIM = {x: 888, y: 350}`, `RIM_R = 16`; tablero `x = 914`, de `y = 286` a `414`; `THREE_R = 420` desde el aro, con rectas de esquina en `y = 60` e `y = 640` hasta cortar el arco; zona pintada `x ∈ [620, 1000]`, `y ∈ [230, 470]`; `CHECK = {x: 408, y: 350}` (punto de saque); `PLAYER_R = 22`, `BALL_R = 12`; velocidades, aceleración, crossover (`DRIBBLE_MS 250`, `DRIBBLE_CD_MS 2500`), robo (`STEAL_MS 200`, `STEAL_REACH 30`, `STEAL_CD_MS 800`, `STUN_MS 600`) iguales que el fútbol; `MATCH_MS 180000`, `WIN_POINTS 21`, `BASKET_PAUSE_MS 1200`, `START_PAUSE_MS 1000`; `TICK_HZ 60`. `matchMs()` como el del fútbol con `bc-match-ms`.

**Interfaces (Produces):**

```ts
export type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number }
export type Player = Body & { fx: number; fy: number; state: 'free' | 'dribble' | 'steal' | 'stunned' | 'shooting'; stateMs: number; dribbleCd: number; stealCd: number; meterMs: number }
export type World = { tick: number; ball: Ball; owner: Side | null; lastTouch: Side | null; mustClear: Side | null; players: Record<Side, Player>; score: Record<Side, number>; clockMs: number; golden: boolean; pauseMs: number; over: Side | null; shot: ShotInFlight | null; noTouch: Record<Side, number>; lastPresses: Record<Side, { dribble: number; steal: number }> }
export type PlayerInput = { mx: number; my: number; shoot: boolean; dribble: number; steal: number }
export function isThree(p: Vec): boolean          // fuera de la línea de 3 (arco o esquinas)
export function initialWorld(): World            // anfitrión con el balón en CHECK, START_PAUSE_MS
export function checkReset(w: World, to: Side): World // balón a `to` en CHECK, el otro a 120 u hacia el aro, pausa BASKET_PAUSE_MS
export function movePlayer(p: Player, input: PlayerInput, dt: number, withBall: boolean): Player
export function step(w: World, inputs: Record<Side, PlayerInput>, dt: number, opts?: { local?: Side }): World
```

`ShotInFlight` lo define la Task 3; aquí `step` solo lo avanza a través de `advanceShot` (Task 3) — en esta task `shot` queda siempre `null`.

Reglas de esta task: balón llevado pegado delante del jugador (`CARRY_DIST`), con bote visual (`z` oscila 0–18 u a 3 Hz, solo dibujo); balón suelto rueda con rozamiento y rebota en paredes y tablero; lo coge quien lo toca (`noTouch` 250 ms tras soltarlo); crossover y robo/duelo idénticos al fútbol; `mustClear`: al pasar el balón a un lado por robo, tapón (Task 3) o rebote de un tiro del rival (`lastTouch` era el rival tras un tiro), `mustClear = ese lado`; se limpia cuando su jugador con el balón cumple `isThree`. Con `mustClear === side`, `shoot` no empieza a cargar. Tras rebote ofensivo `mustClear` no cambia.

- [ ] **Step 1: Tests:** `isThree` (el aro no, `CHECK` sí, la esquina `{x:950,y:40}` sí, `{x:950,y:120}` no); movimiento y paredes; quien toca el balón suelto lo coge, y no dentro de `noTouch`; crossover + robo → descolocado 600 ms, sin crossover → robo; `rebote defensivo: mustClear y no carga el tiro hasta salir de la línea de 3`; `rebote ofensivo: puede tirar sin salir`; `checkReset` deja al que saca fuera de la línea de 3 y sin `mustClear`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar (copiando de `futsal/physics.ts` lo aplicable). **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(baloncesto): pista, movimiento, posesión y regla de sacar`.

---

### Task 3: Tiro — medidor, franja verde, puntos, vuelo, aro y tapón

**Files:**
- Create: `src/games/basketball/shot.ts`
- Modify: `src/games/basketball/physics.ts` (integra el tiro en `step`)
- Test: `tests/games/basketball/shot.test.ts`

**Interfaces (Produces):**

```ts
export const METER_MS = 1200            // aguja 0→1→0 (onda triangular) desde que se pulsa
export const GREEN_CENTER = 0.8
export const CONTEST_R = 90             // u entre jugadores para tiro defendido
export const BLOCK_REACH = 2 * PLAYER_R + 30
export function meterValue(ms: number): number
export function greenHalfWidth(dist: number, contested: boolean): number
export type ShotInFlight = { n: number; by: Side; points: 2 | 3; make: boolean; from: Vec; t: number; T: number; seed: number }
export function releaseShot(w: World, side: Side, meter: number, n: number, seed: number): World // tiro en el aire, owner = side
export function advanceShot(w: World, dt: number): { world: World; basket: { by: Side; points: 2 | 3 } | null }
export function blockShot(w: World, blocker: Side): World // balón suelto hacia fuera, shot = null
```

Valores: `greenHalfWidth` = `0.25` si `dist < 120` (bandeja); si no, interpola linealmente de `0.14` en `dist = 120` a `0.06` en `dist = 480` y queda en `0.04` desde `600`; `contested` (rival a < `CONTEST_R` y en el cono de 60° hacia el aro) la multiplica por `0.5`. `make = |meter − GREEN_CENTER| ≤ greenHalfWidth`. Vuelo `T = 550 + dist·0.9` ms en arco (`z` parabólica con máximo 200 u); al llegar: si `make`, `basket` con los puntos y `checkReset` del rival; si no, rebote en el aro: balón suelto desde el aro con dirección `atan2` sorteada con `seed` (abanico de 220° hacia fuera del tablero) y velocidad 260–380 u/s, `lastTouch = by`. Mientras dura el tiro nadie puede tocar el balón. Pulsar tirar pone al jugador en `'shooting'` (quieto); soltar llama a `releaseShot` con `meterValue(meterMs)`.

- [ ] **Step 1: Tests:** `meterValue` (0, 600 → 1, 1200 → 0); `greenHalfWidth(80,false) === 0.25`, `(480,false) ≈ 0.06`, `(700,false) === 0.04`, defendido = mitad; `soltar en el centro de la franja entra y suma 2 dentro / 3 fuera`; `soltar fuera de la franja falla y el balón queda suelto junto al aro con lastTouch del tirador`; `misma seed → mismo rebote`; `tras canasta, saca el rival desde CHECK`; `blockShot deja el balón suelto alejándose del aro y sin tiro`; `con el rival encima la franja es más estrecha`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(baloncesto): tiro con medidor, canastas de 2 y 3, rebote y tapón`.

---

### Task 4: Protocolo, controlador y roles (autoridad repartida)

**Files:**
- Create: `src/games/basketball/protocol.ts`, `controller.ts`, `roles.ts`, `store.ts`, `input.ts`
- Test: `tests/games/basketball/protocol.test.ts`, `controller.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces:

```ts
export type BcView = { world: World; mySide: Side; waiting: boolean; transport: 'p2p' | 'relay' | 'store'; rttMs: number | null; canBlock: boolean }
export function startBasketball(session: MatchSession, onFrame: (v: BcView) => void, clock?: Clock, opts?: { world?: World }): { ready(): void; stop(): void }
export function createInputReader(input: InputSource): () => PlayerInput // sin giro por lado
```

Copiar la estructura de `src/games/futsal/{controller,roles,protocol,store}.ts` (hseq + own, traspasos repetidos con `age`, `grab` juzgado contra la trayectoria reciente con `ownTouchAt`, `steal`/`stun`, `hi`/`ho`, corrección arrastrada, `epoch` + `resume`, pendientes en sessionStorage con prefijo `bc-`, instantáneas finales). Diferencias:
- **Dueño del balón:** quien lo lleva; suelto, el último que lo tocó (`lastTouch`), no hay mitades. El tirador es dueño durante el vuelo y del rebote hasta que alguien lo coja.
- **Tiro:** al soltar, el tirador manda `st` en el acto con `shot` (`{n, by, points, make, from, t, T, seed}`); el otro lado reproduce el vuelo con `advanceShot` sin decidir nada.
- **Tapón:** si mi jugador está a `≤ BLOCK_REACH` del rival en `'shooting'` (en mi vista), el botón de robo tapona (`canBlock` en la vista → el pad muestra «Tapón»): mando `block {n}` (n del tiro o `-1` si aún carga). El tirador lo acepta si llega mientras carga o hasta `2·latencia + 100 ms` tras soltar y la canasta no se ha sumado; al aceptar: `blockShot`, traspaso al taponador y `mustClear` = taponador si recupera él.
- **Canastas:** las detecta el dueño (el tirador). El anfitrión suma las suyas; el invitado manda `g {n, by, points, poss}` (pendiente en `bc-pg:{matchId}`) y el anfitrión cuenta como mucho una por posesión (`poss` = hseq del saque que siguió). Tras canasta, `checkReset` del que encaja con `hseq` mayor.
- **Final (anfitrión):** `score ≥ WIN_POINTS` → `over`; reloj a 0: con empate `golden`, si no `over`; en `golden`, la siguiente canasta termina.
- Validación estricta en `parseMsg` (números finitos, `points ∈ {2,3}`, `T` en `[300, 2000]`, `meter`/`seed` acotados).

- [ ] **Step 1: Tests de protocolo:** ida y vuelta de `st` con y sin `shot`, `block`, `g`; rechazo de `points: 1`, `T` fuera de rango, NaN, `own` desconocido.
- [ ] **Step 2: Tests de controlador** (andamiaje de `tests/games/futsal/controller.test.ts`: reloj falso, sesión local, red con latencia y pérdida):
  - `con 150 ms por relé, un triple que entra lo ven entrar los dos y suma 3 una sola vez`, también con el `st` del tiro perdido una vez y con recarga del invitado a mitad del vuelo.
  - `tapón a tiempo con 150 ms: nadie suma y el balón pasa al taponador`; `tapón tarde (fuera de ventana): la canasta cuenta`.
  - `rebote defensivo con lag: el que lo coge no puede tirar hasta salir de la línea de 3`.
  - `de 19 a 22 con un triple: termina con finish({winner, score:'22-…'})`; `reloj a 0 con empate → canasta de oro; la siguiente canasta termina`.
  - `crossover del invitado contra robo del anfitrión: el anfitrión queda descolocado`.
  - `recarga del anfitrión: marcador y reloj se conservan`.
  - Prueba larga aleatoria de 60 s por relé (150 ms, 20 % de pérdida): nunca dos dueños más de 500 ms seguidos y marcador igual en los dos lados al final.
- [ ] **Step 3:** FAIL. **Step 4:** Implementar. **Step 5:** verde + `tsc`.
- [ ] **Step 6:** Commit `feat(baloncesto): red con autoridad repartida, tiro y tapón`.

---

### Task 5: Dibujo, módulo y banco de pruebas

**Files:**
- Create: `src/games/basketball/render.ts`, `index.ts`, `basketball.css`, `dev.ts`, `dev/basketball.html`
- Modify: `src/games/registry.ts`, `vite.config.ts`
- Test: `tests/games/basketball/render.test.ts`, `module.test.ts`

**Interfaces (Produces):** `export const basketballModule: GameModule` (`id: 'basketball'`, `name: 'Baloncesto'`, `mode: 'realtime'`, sin `options`, `preload: () => import('phaser')`).

Diseño: como `futsal/index.ts` y `render.ts` (Phaser con texturas de avatar y animación de `court/`, profundidad por y, anillo amarillo/rojo bajo los pies, marcador con nombres y reloj, indicador de conexión de `court/hud.ts`, espera del rival, texto de controles bajo la pista: «Mover: WASD o flechas · Tirar: Espacio (mantén y suelta en el verde) · Crossover: Shift · Robar/Tapón: Q»; en táctil: «Arrastra a la izquierda para moverte · Mantén Tirar y suelta en el verde»). Pista de parqué con línea de 3, zona, tablero y aro; balón naranja con escala `1 + z/300` y sombra en el suelo; medidor vertical junto al tirador con la franja verde de su tiro (`greenHalfWidth` con lo que se ve); aviso «Saca de la línea de 3» sobre el jugador propio con `mustClear`; marcador «CANASTA DE ORO» en `golden`; pad táctil con etiquetas «Tirar», «Crossover», «Robar» y `setLabel('steal', canBlock ? 'Tapón' : 'Robar')`. Raíz `.bc-root` con `data-transport` y `window.__bcView` solo con emuladores.

- [ ] **Step 1: Tests:** `basketballModule` está en `registry` sin opciones; el montaje muestra nombres, reloj `3:00`, texto de controles, pad con tres botones; `canBlock` cambia la etiqueta a «Tapón»; render con Phaser simulado: texturas por postura de los dos avatares, balón más grande con `z` alto, medidor visible solo en `'shooting'`.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc` + `npm run build`; captura de escritorio y de iPhone 13 en vertical sin scroll (Playwright, mirada a mano).
- [ ] **Step 5:** Commit `feat(baloncesto): dibujo de la pista, módulo y banco de pruebas`.

---

### Task 6: e2e entre dos navegadores

**Files:** Create `e2e/basketball.e2e.mjs` (calcado de `e2e/futsal.e2e.mjs`).

Pasos: A y B entran con `bc-match-ms = 8000`; por WebRTC A reta a B, los dos en la pista (`p2p`), A tira bandejas desde junto al aro (franja ancha: suelta Espacio cuando `__bcView` muestra la aguja en la franja) hasta ganar; ELO aplicado y partida `finished`; lo mismo por relé; móvil (iPhone 13): el pad aparece y el joystick mueve al jugador; cerrar la pestaña del rival muestra la espera.

- [ ] **Step 1:** Escribir la e2e. **Step 2:** `npx firebase emulators:exec --only auth,firestore,database "node e2e/basketball.e2e.mjs"` en verde (si el bot es inestable por los ~14 fps de la nube, como el del fútbol, documentarlo y que al menos un paso por WebRTC pase).
- [ ] **Step 3:** Commit `test(baloncesto): e2e entre dos navegadores`.
