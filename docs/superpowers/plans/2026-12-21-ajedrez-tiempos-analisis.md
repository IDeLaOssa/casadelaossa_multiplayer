# Ajedrez: modos de tiempo y análisis — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Elegir el ritmo de la partida de ajedrez al retar y analizar las partidas propias con Stockfish en el navegador, marcando brillantes, geniales, imprecisiones, errores y graves.

**Architecture:** El ritmo viaja en `options.time` (opción del juego, como el circuito de las carreras) y entra en `ChessState.control`. El análisis vive en `src/games/chess/analysis/`: un envoltorio UCI de Stockfish en Web Worker (`engine.ts`), funciones puras de clasificación (`classify.ts`) y un orquestador (`analyze.ts`); la pantalla `#/analisis/<matchId>` lee `matches/{id}/messages`, analiza con progreso y muestra el tablero de repaso.

**Tech Stack:** TypeScript, Vite 8, Vitest (jsdom), chess.js (ya en el proyecto), Stockfish 19 lite single (npm `stockfish@19.0.2`, ficheros estáticos), Firebase emuladores + Playwright para e2e.

**Spec:** `docs/superpowers/specs/2026-12-21-ajedrez-tiempos-analisis-design.md`

## Global Constraints

- Ritmos (`options.time`, valor → etiqueta → ms): `'5+3'` → «5+3 · el de siempre» → 300 000 + 3 000; `'1+1'` → «Bala 1+1» → 60 000 + 1 000; `'3+2'` → «Blitz 3+2» → 180 000 + 2 000; `'10+5'` → «Rápida 10+5» → 600 000 + 5 000. `'5+3'` es el primero de `choices` (el valor por defecto). Sin valor o desconocido → 5+3.
- Un solo ELO; las reglas de Firestore NO cambian.
- Stockfish: `public/stockfish/stockfish-19-lite-single.js`, `public/stockfish/stockfish-19-lite-single.wasm` y `public/stockfish/Copying.txt`, copiados del paquete `stockfish@19.0.2` (devDependency). URL en ejecución: `import.meta.env.BASE_URL + 'stockfish/stockfish-19-lite-single.js'`. Solo se crea el Worker al abrir la pantalla de análisis.
- Clasificación (perspectiva del que mueve; `win(cp) = 50 + 50·(2/(1+e^(−0.00368208·cp)) − 1)`; mate a favor = +10 000 cp, en contra = −10 000; `loss = win(mejor) − win(jugada)` en puntos 0–100):
  - `??` grave: loss ≥ 20 · `?` error: 10 ≤ loss < 20 · `?!` imprecisión: 5 ≤ loss < 10.
  - `!!` brillante: cpLoss ≤ 20, sacrificio (el material del que mueve, tras la jugada y las 4 primeras medias jugadas de la línea principal del motor, queda ≥ 2 puntos por debajo del de antes de la jugada; valores 1/3/3/5/9 de `VALOR`), cp después ≥ −50 y cp antes < +500.
  - `!` genial (si no es brillante): cpLoss ≤ 20, hay ≥ 2 jugadas legales, y la segunda mejor está ≥ 150 cp por debajo de la mejor; no cuenta si la segunda sigue ≥ +300.
  - Precisión por jugada `acc = clamp(103.1668·e^(−0.04354·loss) − 3.1669, 0, 100)`; precisión de un jugador = media de sus jugadas, redondeada al entero.
- Colores: brillante `#1baca6`, genial `#5c8bb0`, imprecisión `#f7c045`, error `#ffa459`, grave `#fa412d`.
- Textos exactos: botón «🔍 Analizar partida»; progreso «Analizando… N/M»; resumen «Precisión: 84 % · 1 brillante · 2 geniales · 1 grave» (solo aparecen los conteos > 0, con singular/plural; orden brillante, genial, imprecisión, error, grave); error «No se ha podido cargar la partida».
- Tiempo por posición: `movetime` 300 ms, `MultiPV 2`. Se analiza cada posición una vez (n jugadas → n + 1 posiciones; la de un final de mate/ahogado no necesita motor).
- Textos y comentarios en español; tests con nombres y correos ficticios (Ana, Beto, @example.com). Nada de fotos ni del correo del usuario.

## Review Focus

- Partida terminada por rendición o tiempo en la jugada 1 o 0: el análisis no rompe (0 o 1 jugadas) — test en Task 3.
- Promociones y enroques en la conversión SAN ↔ UCI de la línea del motor — test en Task 2.
- Mates (`score mate N`, también `mate 0`/posiciones finales) en la clasificación y la barra — test en Task 2.
- Salir de la pantalla a mitad: el Worker se termina y no llegan actualizaciones tardías — test en Task 3.
- Partidas antiguas sin `options.time`: reloj 5+3 en juego y en repaso — test en Task 1.

---

### Task 1: Modos de tiempo

**Files:**
- Create: `src/games/chess/time-control.ts`; Test: `tests/games/chess/time-control.test.ts`
- Modify: `src/games/chess/config.ts` (quitar `INITIAL_MS`/`INCREMENT_MS`), `logic.ts`, `index.ts`, `src/ui/catalog.ts` (blurb «De bala 1+1 a rápida 10+5»), y donde se muestre el resumen de opciones en el reto y la VS (`src/ui/components/option-summary.ts`, `outgoing-challenge.ts`, `vs-screen.ts`, aviso de reto entrante) para que el ritmo del ajedrez se vea; tests existentes de `logic` y del módulo.

**Interfaces:**
- Produces:
  - `type TimeControl = { id: string; label: string; initialMs: number; incrementMs: number }`
  - `TIME_CONTROLS: TimeControl[]` (orden de la Global Constraint) y `resolveTimeControl(options?: Record<string, string>): TimeControl`.
  - `ChessState.control: TimeControl`; `initialState(fen?: string, control?: TimeControl)`, `rebuild(entries, fen?, control?)`, `replay(sans, fen?, control?)` — por defecto 5+3; `applyEntry` usa `s.control.incrementMs`.
  - `chessModule.options = [{ key: 'time', label: 'Ritmo', display: 'select', choices: TIME_CONTROLS.map(...) }]`.
  - En la partida, una etiqueta `.chess-control` con `control.label` junto a los relojes.

- [ ] **Step 1: Tests que fallan:** `resolveTimeControl({time:'1+1'})` → 60 000/1 000; `{}` y `{time:'x'}` → 5+3; `initialState(undefined, bala).clock` = 60 000 cada uno; tras una jugada con `rebuild(..., blitz)` el que movió gana 2 000; `chessModule.options[0].choices[0].value === '5+3'`; montar el ajedrez con `options: { time: '10+5' }` muestra «10:00» y `.chess-control` «Rápida 10+5».
- [ ] **Step 2:** `npx vitest run tests/games/chess` → FAIL.
- [ ] **Step 3:** Implementar. El resumen de opciones en reto/VS: si el juego tiene una opción `select` (sin tarjetas), mostrar su etiqueta igual que hoy se muestra el circuito (reutilizar el estilo existente).
- [ ] **Step 4:** `npx vitest run` y `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Commit `feat(ajedrez): modos de tiempo bala, blitz, 5+3 y rápida`.

### Task 2: Motor y clasificación

**Files:**
- Create: `src/games/chess/analysis/engine.ts`, `classify.ts`, `analyze.ts`; `public/stockfish/*` (3 ficheros); Tests: `tests/games/chess/analysis/{engine,classify,analyze}.test.ts`
- Modify: `package.json` (devDependency `stockfish@19.0.2`; un script `copy-stockfish` no hace falta: se copian los ficheros una vez y se commitean).

**Interfaces:**
- Produces:
  - `engine.ts`: `type PvLine = { uci: string[]; cp: number }` (mate ya convertido a ±10 000, perspectiva del que mueve); `interface Engine { analyse(fen: string): Promise<PvLine[]>; destroy(): void }` (devuelve hasta 2 líneas, la mejor primero); `createEngine(workerFactory?: () => Worker): Engine` — por defecto `new Worker(BASE_URL + 'stockfish/stockfish-19-lite-single.js')`; envía `uci`, `setoption name MultiPV value 2`, `isready`, y por posición `position fen …` + `go movetime 300`, recoge `info … multipv k score cp|mate … pv …` hasta `bestmove`. Analiza una posición cada vez (cola).
  - `classify.ts`: `winPercent(cp)`, `moveAccuracy(loss)`, `type Mark = 'brilliant'|'great'|'inaccuracy'|'mistake'|'blunder'|null`, `classifyMove(i: { before: PvLine[]; after: PvLine[]; fenBefore: string; played: string /* uci */ }): { mark: Mark; loss: number; cpLoss: number; best: string /* uci */ }`, `summaryText(marks: Mark[], accuracy: number): string`.
  - `analyze.ts`: `type AnalyzedMove = { san: string; uci: string; color: Color; fenBefore: string; fenAfter: string; mark: Mark; best: string; evalAfter: number /* cp, blancas */ }`; `analyzeGame(sans: string[], engine: Engine, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ moves: AnalyzedMove[]; accuracy: Record<Color, number> }>`.

- [ ] **Step 1: Tests que fallan (`classify.test.ts`):** `winPercent(0) === 50`; `winPercent(10000) > 99`; pérdidas 4, 5, 10, 20 → null, `inaccuracy`, `mistake`, `blunder`; genial con mejor +100 y segunda −100; no genial si la segunda sigue en +350; no genial con una sola jugada legal; brillante con un sacrificio de alfil que el motor da como mejor (FEN fijo del test, línea del motor simulada); no brillante con +600 antes; `summaryText(['brilliant','great','great','blunder',null], 84)` = «Precisión: 84 % · 1 brillante · 2 geniales · 1 grave».
- [ ] **Step 2: Tests que fallan (`engine.test.ts`, Worker falso):** parsea `score cp`, `score mate 3` (→ +10 000), `score mate -2` (→ −10 000) y dos `multipv`; dos `analyse` seguidos se encolan; `destroy` termina el Worker y rechaza lo pendiente.
- [ ] **Step 3: Tests que fallan (`analyze.test.ts`, motor falso):** progreso 1..n+1; promoción `e8=Q` y enroque `O-O` producen UCI `e7e8q`/`e1g1`; 0 jugadas → `moves: []` y precisión 100; `signal.abort()` a mitad rechaza con `AbortError` sin más `onProgress`.
- [ ] **Step 4:** Run → FAIL. **Step 5:** Implementar (copiar los 3 ficheros de `node_modules/stockfish/bin/` y `Copying.txt`). **Step 6:** `npx vitest run`, `npx tsc --noEmit`, y `npm run build` (comprobar que `dist/stockfish/` existe) → verde.
- [ ] **Step 7:** Commit `feat(ajedrez): motor Stockfish y clasificación de jugadas`.

### Task 3: Pantalla de análisis y botones

**Files:**
- Create: `src/ui/screens/analysis.ts`, estilos en `src/games/chess/chess.css` o `src/ui/styles.css`; Test: `tests/ui/screens/analysis.test.ts`
- Modify: `src/ui/router.ts` (ruta `analisis` con parámetro `id`), `src/ui/app.ts` (montar la pantalla), `src/ui/screens/result.ts`, `src/ui/screens/profile.ts`; función de lectura de jugadas en `src/core/matches.ts`: `loadChessEntries(matchId: string, fb?): Promise<Entry[]>` (lee `matches/{id}/messages` ordenado por `seq`, devuelve `data`).

**Interfaces:**
- Consumes: Task 1 `rebuild/replay/resolveTimeControl`; Task 2 `createEngine`, `analyzeGame`, `summaryText`, colores.
- Produces: `mountAnalysis(container, { matchId, uid, engineFactory?, loadEntries? })` con:
  - Cabecera con los dos jugadores, ritmo y resultado (`describeOutcome`), y un resumen `summaryText` por jugador.
  - Tablero (`createBoard`, orientación del color del usuario) sin interacción de piezas, barra de ventaja vertical (`.an-eval`, altura = `winPercent` de blancas), flecha verde con `best` (capa de `arrows.ts`) cuando la jugada no fue la mejor o tiene marca de fallo.
  - Lista de jugadas con el símbolo y el color de su marca; ◀ ▶, ← →, tocar una jugada; empieza en la posición inicial.
  - Progreso «Analizando… N/M» mientras dura; la lista y las marcas se rellenan al terminar.
  - Error «No se ha podido cargar la partida» + «Volver».
  - `destroy()` aborta el análisis y termina el motor.
- Botón «🔍 Analizar partida» en `result.ts` y en cada fila de ajedrez del perfil propio, solo si `game === 'chess'`, `status !== 'active'` y el usuario está en `players`; navega a `#/analisis/<id>`.

- [ ] **Step 1: Tests que fallan** (`analysis.test.ts` con `loadEntries` y motor falsos): muestra progreso y luego la lista con «!!» en la jugada marcada; ← → cambia la posición del tablero; la flecha aparece en una jugada con `blunder`; `loadEntries` que rechaza → texto de error; `destroy()` a mitad → el motor falso recibe `destroy` y no hay errores tardíos; partida de 1 jugada terminada por rendición se muestra sin romper.
- [ ] **Step 2: Tests que fallan:** el botón aparece en `result.ts` para ajedrez terminado y no para air hockey ni para ajedrez activo; idem en filas del perfil propio y no en el ajeno.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implementar. **Step 5:** `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 6:** Commit `feat(ajedrez): pantalla de análisis con brillantes, geniales y fallos`.

### Task 4: e2e y capturas

**Files:**
- Create: `e2e/chess-analysis.e2e.mjs` (copiar el arranque de usuarios/emuladores de `e2e/estadio.e2e.mjs`)

- [ ] **Step 1:** Escenario con emuladores (`npx firebase emulators:exec --only auth,firestore,database "node e2e/chess-analysis.e2e.mjs"`): Ana reta a Beto al ajedrez eligiendo «Bala 1+1»; la VS y la partida muestran «Bala 1+1» y el reloj «1:00»; juegan el mate del pastor (1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6?? 4.Qxf7#); en el resultado, «🔍 Analizar partida» → «Analizando…» → la lista muestra `??` en `Nf6` y el resumen; ← → mueven el tablero. Motor real (Stockfish en Chromium).
- [ ] **Step 2:** Capturas a iPhone 13 (`devices['iPhone 13']`) de la pantalla de análisis con una jugada marcada seleccionada → `e2e/shots/` NO (no se commitean): guardarlas en el workspace del plan, `shots/`.
- [ ] **Step 3:** Ejecutar también `node e2e/estadio.e2e.mjs` con emuladores (toca el ajedrez) → verde.
- [ ] **Step 4:** Commit `test(e2e): ritmo del ajedrez y análisis tras la partida`.
