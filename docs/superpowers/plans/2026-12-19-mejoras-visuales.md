# Mejoras visuales de los juegos — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Piezas capturadas y flechas en el ajedrez; flecha de chute, «¡GOL!» y estela en el fútbol; arco del tiro y «+2/+3» en el baloncesto; flecha al rival, mejor/última vuelta y partículas en las carreras; y estadísticas de la partida en la pantalla de resultado para todos los juegos.

**Architecture:** Todo es local a cada navegador (nada nuevo por la red ni en Firestore). Las estadísticas viajan del juego a la pantalla de resultado por `MatchResult.stats` → `sessionStorage` (las guarda `createMatchSession.finish`). Los efectos se dibujan en los renderers existentes (Phaser) o en capas DOM/SVG ya presentes.

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Phaser 3.90, chess.js.

**Spec:** `docs/superpowers/specs/2026-12-19-mejoras-visuales-design.md`.

## Global Constraints

- Nada de esto viaja por la red ni se escribe en Firestore; no se tocan `firestore.rules` ni los protocolos de los juegos.
- Estadísticas: `MatchResult.stats?: MatchStats` con `MatchStats = { rows: { label: string; me: string; opp: string }[] }` (valores ya formateados en español, desde mi perspectiva). `createMatchSession.finish` guarda `stats` en `sessionStorage['match-stats:' + matchId]` (JSON) antes de reportar; la pantalla de resultado la lee y pinta una tabla «Tú / Rival» bajo los jugadores. Sin datos → sin tabla.
- Estadísticas por juego: Ajedrez «Jugadas», «Capturas», «Material» (+N/0); Fútbol sala «Goles», «Tiros», «Posesión» (%); Baloncesto «Puntos», «Tiros», «Acierto» (%), «Triples»; Air hockey «Goles», «Golpes», «Velocidad máx.» (u/s); Carreras «Tiempo», «Mejor vuelta», una fila por vuelta «Vuelta N» (el rival «—» si no se conoce).
- Valores de material: peón 1, caballo 3, alfil 3, torre 5, dama 9.
- Flechas del ajedrez solo con ratón (botón derecho); solo locales; un clic izquierdo o una jugada nueva las borran; sin menú contextual sobre el tablero.
- Efectos con tope (partículas ≤ 60 vivas por coche; estela ≤ 12 puntos) y respetando `prefersReducedMotion()` (`src/ui/motion.ts`) para los rótulos animados (sin animación, pero visibles).
- Textos en español; tests con nombres y correos ficticios. Commits en español con las líneas `Co-Authored-By` / `Claude-Session` de la sesión.
- Las e2e de cada juego tocado siguen en verde (las de fútbol y carreras pueden ser inestables a ~14 fps en la nube: al menos un paso por WebRTC en verde).

## Review Focus

1. Recargar a mitad de partida y terminar: las estadísticas que salgan no pueden ser absurdas (p. ej. posesión > 100 %, más tiros que goles negativos); si un juego no puede reconstruirlas tras recargar, que las omita o empiece de cero, nunca valores incoherentes. → tests en cada task de juego.
2. El clic derecho en el tablero no abre el menú del navegador, no mueve piezas ni deja la pieza «agarrada»; arrastrar con el izquierdo sigue funcionando igual. → test en Task 2.
3. Abrir el resultado de una partida antigua (historial) o en otra pestaña: sin tabla y sin errores. → test en Task 1.
4. Efectos en móvil: la estela, las partículas y los rótulos no tapan el pad táctil ni el HUD y no se acumulan objetos de Phaser (se reciclan o destruyen). → tests de render en Tasks 3, 4 y 6.
5. Piezas capturadas tras promoción: una dama de promoción capturada cuenta como dama y el material sigue cuadrando. → test en Task 2.

---

### Task 1: Estadísticas de la partida en la pantalla de resultado

**Files:**
- Modify: `src/core/contracts.ts`, `src/core/session.ts`, `src/ui/screens/result.ts`, `src/ui/styles.css`
- Create: `src/core/match-stats.ts`
- Test: `tests/core/match-stats.test.ts`, tests existentes de `session` y de la pantalla de resultado (ampliar)

**Interfaces (Produces):**

```ts
// contracts.ts
export type MatchStats = { rows: { label: string; me: string; opp: string }[] }
// MatchResult gana: stats?: MatchStats
// match-stats.ts
export function saveMatchStats(matchId: string, stats: MatchStats): void
export function loadMatchStats(matchId: string): MatchStats | null // valida la forma; basura → null
export function pct(part: number, total: number): string // «57 %»; total 0 → «—»
```

- [ ] **Step 1: Tests:** `saveMatchStats`/`loadMatchStats` ida y vuelta; JSON roto o con forma rara → null; `pct(4,7)==='57 %'`, `pct(0,0)==='—'`. `finish({winner:'me', stats})` guarda las estadísticas y **no** las mete en el reporte de Firestore (el reporte sigue con `winner/reason/score`). La pantalla de resultado con `match-stats:<id>` pinta una tabla con cabecera «Tú» / «Rival» y una fila por estadística; sin datos no pinta tabla.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar (tabla compacta, legible en iPhone, en el estilo de `.result-card`). **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(resultado): estadísticas de la partida`.

---

### Task 2: Ajedrez — capturas, material, flechas y estadísticas

**Files:**
- Modify: `src/games/chess/index.ts`, `board.ts`, `logic.ts`, `chess.css`
- Create: `src/games/chess/arrows.ts`
- Test: `tests/games/chess/logic.test.ts`, `mount.test.ts`, nuevo `tests/games/chess/arrows.test.ts`

**Interfaces (Produces):**

```ts
// logic.ts
export function capturedBy(fen: string): { white: PieceSymbol[]; black: PieceSymbol[] } // piezas que ha capturado cada color, ordenadas p,n,b,r,q; por diferencia con el material inicial (promociones: la pieza que falta del rival)
export function materialDiff(fen: string): number // blanco − negro
// arrows.ts
export type Mark = { kind: 'arrow'; from: Square; to: Square } | { kind: 'circle'; sq: Square }
export function toggleMark(marks: Mark[], m: Mark): Mark[]
export function createArrowLayer(boardEl: HTMLElement, orientation: Color): { set(marks: Mark[]): void; el: SVGSVGElement; destroy(): void }
```

Capturas bajo el nombre de cada jugador (`.chess-captured` con glifos pequeños agrupados) y «+N» al que va por delante. Gestos en `board.ts`: `pointerdown` con `button === 2` inicia una marca, `pointerup` con botón 2 la cierra (misma casilla → círculo; otra → flecha), `contextmenu` con `preventDefault` sobre el tablero; botón izquierdo o jugada nueva → `marks = []`. La capa SVG lleva `pointer-events: none`. Estadísticas al terminar: «Jugadas» (las de cada color), «Capturas» (número), «Material» (+N/0) vía `session.finish({..., stats})` en `toMatchResult` o donde se llama a `finish`. Revisar en una captura de iPhone 13 que la lista de jugadas, el jaque en rojo y el reloj rojo se ven; si la lista no se ve en móvil, arreglarlo.

- [ ] **Step 1: Tests:** `capturedBy` en una partida con capturas (`1.e4 d5 2.exd5 Qxd5` → blancas capturaron [p], negras [p]); `materialDiff` 0 ahí, +9 tras capturar la dama; promoción a dama capturada cuenta como dama sin desajustar el material; `toggleMark` añade y quita; en el montaje: clic derecho arrastrando e2→e4 crea una flecha en la capa, repetir la quita, clic derecho en una casilla crea un círculo, clic izquierdo las borra, `contextmenu` queda prevenido, el clic derecho no selecciona ni mueve piezas; las capturas y «+N» aparecen bajo los nombres; `finish` lleva `stats` con las tres filas.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`; capturas de escritorio con flechas y de iPhone 13 (Playwright con `dev/chess.html`), mirada a mano.
- [ ] **Step 5:** Commit `feat(ajedrez): piezas capturadas, material, flechas y estadísticas`.

---

### Task 3: Fútbol sala — flecha de chute, «¡GOL!», estela y estadísticas

**Files:**
- Modify: `src/games/futsal/render.ts`, `index.ts`, `controller.ts`, `futsal.css`
- Test: `tests/games/futsal/render.test.ts`, `controller.test.ts` (o el que cubra el final), módulo

**Interfaces:** `FsView` gana lo necesario para los efectos (p. ej. `lastGoal: { n: number; by: Side } | null`) y el controlador acumula estadísticas locales: tiros de cada lado (chute propio al soltar; del rival, cuando su `st` muestra un chute nuevo o el balón sale de su pie con velocidad de chute), posesión por tiempo con el balón controlado. Se pasan en `finish({..., stats})` con filas «Goles», «Tiros», «Posesión».

- [ ] **Step 1: Tests:** cargando el chute, el render dibuja una flecha delante de mi jugador cuya longitud crece con `charge` (0 → no hay flecha); con la flecha la barra de carga puede quedarse; al cambiar el marcador aparece «¡GOL!» y desaparece tras su duración (sin animación con movimiento reducido); con balón rápido hay estela de ≤ 12 puntos y sin acumular objetos en 1000 frames; `finish` lleva las tres filas y la posesión suma 100 % entre los dos (± redondeo); tras recargar, las estadísticas empiezan de cero sin valores incoherentes.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`; captura de escritorio y de iPhone horizontal con la flecha y el «¡GOL!».
- [ ] **Step 5:** Commit `feat(futsal): flecha de chute, ¡GOL!, estela y estadísticas`.

---

### Task 4: Baloncesto — arco del tiro, «+2/+3» y estadísticas

**Files:**
- Modify: `src/games/basketball/render.ts`, `index.ts`, `controller.ts`, `basketball.css`
- Test: `tests/games/basketball/render.test.ts`, `controller.test.ts`, módulo

**Interfaces:** el render dibuja, con mi jugador en `'shooting'`, un arco punteado de mi jugador al aro (puntos más grandes en el medio para sugerir altura), verde si la aguja está en la franja (`greenHalfWidth`, como el medidor) y blanco si no. Al sumarse una canasta (cambio de marcador), «+2»/«+3» sube y se desvanece sobre el aro. El controlador cuenta tiros (al soltar: los míos; los del rival con su `st.shot` nuevo), canastas, triples; `finish` con «Puntos», «Tiros», «Acierto», «Triples».

- [ ] **Step 1: Tests:** arco visible solo cargando y con el color según la franja; «+3» tras un triple y «+2» tras una de dos, que desaparecen; sin acumular objetos; estadísticas: dos tiros, una canasta de 3 → «Tiros 2», «Acierto 50 %», «Triples 1»; tras recargar, empiezan de cero coherentes.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`; capturas.
- [ ] **Step 5:** Commit `feat(baloncesto): arco del tiro, +2/+3 y estadísticas`.

---

### Task 5: Air hockey — estadísticas

**Files:** Modify `src/games/airhockey/controller.ts` (y donde se llame a `finish`); Test: su controller test.

El controlador cuenta los golpes de cada mazo al disco (los míos en local; los del rival cuando su autoridad me cede el disco tras un golpe suyo o por los eventos que ya existan) y la velocidad máxima del disco vista; `finish` con «Goles», «Golpes», «Velocidad máx.».

- [ ] **Step 1: Tests:** tras unos golpes simulados, las filas cuadran; sin golpes, «0». **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc`.
- [ ] **Step 5:** Commit `feat(air-hockey): estadísticas de la partida`.

---

### Task 6: Carreras — flecha al rival, mejor/última vuelta, partículas y estadísticas

**Files:**
- Modify: `src/games/racing/render.ts`, `index.ts`, `controller.ts`, `race.ts`, `racing.css`
- Test: `tests/games/racing/render.test.ts`, `race.test.ts`, `controller.test.ts`, `module.test.ts`

**Interfaces:**

```ts
// race.ts
export function lapTimes(p: Progress, t: Track): number[] // ms de cada vuelta completada (de la traza o de marcas guardadas al cruzar la meta)
// render.ts
export function offscreenArrow(cam: { x: number; y: number; zoom: number }, viewW: number, viewH: number, target: { x: number; y: number }): { x: number; y: number; angle: number } | null // null si el objetivo se ve
```

- Flecha en el borde (DOM o Phaser) hacia el rival cuando no se ve, con su diferencia «+1,4 s».
- HUD: «Mejor 0:31.2 · Última 0:32.0» (mías), «—» hasta la primera vuelta.
- Partículas desde las ruedas traseras con `skid > 0,5`: polvo marrón en `dirt`, blanco en `snow`/`ice`, gris claro en `asphalt`; ≤ 60 vivas por coche, recicladas.
- Estadísticas: «Tiempo» (mío / del rival o «—»), «Mejor vuelta» (mía / «—» del rival si no se conoce), «Vuelta 1..N» (mías / «—»).

- [ ] **Step 1: Tests:** `offscreenArrow` null con el rival dentro de la vista y en el borde correcto apuntando a él fuera; `lapTimes` con 3 vueltas simuladas; HUD muestra mejor/última; partículas: color por suelo, tope de 60, sin acumular objetos en 1000 frames; `finish` lleva las filas.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** verde + `tsc` + `npm run build`; capturas de iPhone en Amorebieta derrapando y con el rival fuera de vista.
- [ ] **Step 5:** Commit `feat(carreras): flecha al rival, mejor vuelta, partículas y estadísticas`.

---

### Task 7: Verificación con dos navegadores

**Files:** Modify las e2e si un selector cambió; no cambia código de producto salvo un fallo real (con test).

- [ ] **Step 1:** Ejecutar una vez `npx firebase emulators:exec --only auth,firestore,database "node e2e/<juego>.e2e.mjs"` para chess (si existe), futsal, basketball, airhockey (si existe) y racing; donde la e2e llega a la pantalla de resultado, comprobar además que aparece la tabla de estadísticas (añadir esa aserción). Inestabilidad conocida a ~14 fps: documentar y que al menos el paso WebRTC pase.
- [ ] **Step 2:** Commit `test(e2e): la pantalla de resultado muestra las estadísticas`.
