# Torneo de carreras y GP Fernando Alonso — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un circuito nuevo, «GP Fernando Alonso», y un torneo de eliminatorias de carreras que dura unos días, con cuadro, plazos, avance seguro por reglas de Firestore y un campeón con 🏆.

**Architecture:** El circuito es un `TrackDef` más (tema visual nuevo `'gp'`). El torneo vive en `tournaments/{tid}` con subcolecciones `entries/{uid}` y `slots/{sid}`. La lógica pura del cuadro (`src/core/tournament-bracket.ts`) calcula cabezas de serie, exenciones, ids de cruce y avance; `src/core/tournaments.ts` hace las lecturas/escrituras; `firestore.rules` valida cada transición. La UI: admin (crear, cerrar y sortear, fijar ganador, cancelar), tarjeta del menú, pantalla `#/torneo/<id>` y 🏆 del campeón.

**Tech Stack:** TypeScript, Vite 8, Vitest (jsdom), Firebase Firestore + reglas (tests con emuladores: `npm run test:rules`), Phaser 3 (dibujo de carreras), Playwright e2e con emuladores.

**Spec:** `docs/superpowers/specs/2026-12-22-torneo-carreras-design.md`

## Global Constraints

- Circuito: id `'alonso'`, nombre «GP Fernando Alonso», tagline «Asfalto · largo y técnico», `base: 'asphalt'`, `car: 'f1'`, `theme: 'gp'`, anchura entre 160 y 180, `runoff` ≤ 50, longitud de la línea central ≥ 1,8 × la de Mónaco. Disponible en el selector normal de circuitos y en «Al azar».
- Torneo: solo `game: 'racing'`; un único torneo con `status` `'signup'` o `'running'` a la vez. Por defecto: inscripción 2 días, ronda 3 días. Mínimo 2 inscritos para sortear.
- Cuadro: tamaño = siguiente potencia de 2 ≥ inscritos; cabezas de serie por ELO de carreras (desc.; desempate por fecha de inscripción); exenciones a las mejores cabezas; emparejamiento estándar (en un cuadro de 8: 1–8, 4–5, 3–6, 2–7 en ese orden de arriba abajo).
- Ids de cruce `r<ronda>-<índice>` (ronda 0 = primera). El ganador de `r<k>-<i>` va a `r<k+1>-<⌊i/2⌋>`, como `a` si `i` es par y `b` si es impar.
- Nombres de ronda por distancia a la final: 0 «Final», 1 «Semifinal», 2 «Cuartos», 3 «Octavos», 4 «Dieciseisavos».
- Circuito de cada cruce: la final siempre `'alonso'`; el resto, sorteado de forma determinista con el id del torneo y del cruce entre los otros circuitos (decisión del controlador: así la final es especial).
- Opciones del reto de un cruce: `{ circuit, tournament: <tid>, slot: <sid> }`.
- `how`: `'race' | 'deadline' | 'admin' | 'bye'`. Una carrera anotada en el cruce gana siempre al plazo; el plazo solo vale con `request.time > deadline` y sin partida anotada (o con la anotada terminada en empate), y hace avanzar al de más ELO al sortear (`eloA`/`eloB`), desempate por mejor cabeza de serie (número menor).
- Textos exactos: «Me apunto», «Me borro», «Retar», «Pasar por plazo», «Ver cuadro»; tarjeta «<Torneo> · <Ronda>: te toca contra <Nombre> · quedan N días» (1 → «queda 1 día»; < 1 día → «quedan N h»; vencido → «plazo vencido»); abandono pendiente: «Esperando a que <Nombre> confirme el abandono · el admin puede decidir»; campeón: «🏆» tras el nombre; perfil: «Campeón de: <Torneo> (<mes abreviado> <año>)».
- Las reglas de Firestore son la frontera de seguridad: ninguna transición sin su regla y su test con emuladores. Iñigo desplegará con `npx firebase deploy --only firestore:rules`.
- Textos y comentarios en español; tests con nombres y correos ficticios (Ana, Beto, Bea, Mario; @example.com). Nada del correo del usuario ni fotos.

## Review Focus

- Un jugador intenta fijar `winner` con una partida de otro cruce, de otro circuito o fuera del torneo, o con una partida en disputa → las reglas lo rechazan — tests en Task 3.
- El perdedor de más ELO pulsa «Pasar por plazo» después de que la carrera ya se corrió (partida anotada) → rechazado — test en Task 3.
- Con 2, 3, 5, 9 y 10 inscritos el cuadro tiene las exenciones correctas y nadie se cruza consigo mismo; las exenciones se propagan a la segunda ronda sin carrera — tests en Task 2.
- Dos jugadores escriben el avance a la vez (los dos ven el resultado) → no se duplica ni se corrompe el cruce siguiente (transacción o escritura idempotente) — test en Task 3.
- Un inscrito que se borra justo antes del sorteo, o un torneo cancelado a mitad → la tarjeta del menú y la pantalla del cuadro no rompen — tests en Task 4.

---

### Task 1: Circuito GP Fernando Alonso

**Files:**
- Modify: `src/games/racing/tracks.ts` (nuevo `TrackDef`, `CircuitId`, `CIRCUIT_IDS`), `src/games/racing/track.ts` (`theme` admite `'gp'`), `src/games/racing/render.ts` (decorado del tema: tribunas, pianos rojo/blanco en el exterior de las curvas, gradas cerca de meta), `src/games/racing/preview.ts` (miniatura), `src/games/racing/dev.ts` (comentario de circuitos), tests existentes de tracks/preview/render.
- Test: `tests/games/racing/tracks.test.ts` (o el que ya cubra los circuitos)

**Interfaces:**
- Produces: `CircuitId` incluye `'alonso'`; `trackById('alonso')`; `CIRCUIT_IDS` con 5 circuitos (el nuevo al final).

- [ ] **Step 1: Tests que fallan:** `trackById('alonso')` con nombre «GP Fernando Alonso», `car === 'f1'`, `theme === 'gp'`; longitud ≥ 1,8 × Mónaco; la pista no se cruza a sí misma (usar la comprobación que ya tengan los tests de circuitos, o una de intersección de segmentos de los bordes); `resolveCircuit('alonso', …) === 'alonso'`; «Al azar» puede dar `'alonso'`.
- [ ] **Step 2:** `npx vitest run tests/games/racing` → FAIL.
- [ ] **Step 3:** Diseñar el trazado con `fillet`/`spline` según el spec (recta larga con frenada, eses rápidas, horquilla muy cerrada, chicane, zona lenta encadenada) e implementar el tema.
- [ ] **Step 4:** `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Captura con Playwright de `dev/racing.html?circuito=alonso` (escritorio y iPhone 13) en el workspace del plan, `shots/`; mirarla: la pista se ve completa en el minimapa, el decorado distingue el tema de Mónaco, el coche entra por las curvas cerradas.
- [ ] **Step 6:** Commit `feat(carreras): circuito GP Fernando Alonso`.

### Task 2: Lógica pura del cuadro

**Files:**
- Create: `src/core/tournament-bracket.ts`; Test: `tests/core/tournament-bracket.test.ts`

**Interfaces:**
- Produces:
  - `type Entrant = { uid: string; elo: number; at: number }`
  - `type SlotSeed = { sid: string; round: number; index: number; a: string | null; b: string | null; seedA: number | null; seedB: number | null; eloA: number | null; eloB: number | null; circuit: CircuitId; winner: string | null; how: 'bye' | null }`
  - `bracketSize(n: number): number`, `roundsOf(size: number): number`, `slotId(round, index): string`, `nextOf(sid): { sid: string; side: 'a' | 'b' } | null` (null en la final), `roundName(round: number, rounds: number): string`
  - `drawBracket(tid: string, entrants: Entrant[]): SlotSeed[]` — todos los cruces de todas las rondas; los de la primera ronda con un solo jugador quedan con `winner` = ese jugador y `how: 'bye'`, y ese jugador ya colocado en su cruce de la segunda ronda; cruces de rondas futuras con `a/b` null.
  - `circuitFor(tid: string, sid: string, isFinal: boolean): CircuitId` (determinista; final → `'alonso'`).
  - `deadlineWinner(s: { a: string; b: string; eloA: number; eloB: number; seedA: number; seedB: number }): string`

- [ ] **Step 1: Tests que fallan:** `bracketSize` 2→2, 3→4, 5→8, 10→16; con 10 inscritos de ELO distinto: 16 plazas, 6 exenciones exactamente a las cabezas 1–6, cruces de primera ronda 7–10, 8–9 (en el orden estándar), nadie repetido; con 2 → una sola ronda «Final» en `'alonso'`; con 3 → la cabeza 1 exenta y ya colocada en la final; `nextOf('r0-3')` → `{ sid: 'r1-1', side: 'b' }`; `nextOf` de la final → null; `roundName` para 16 plazas: «Octavos», «Cuartos», «Semifinal», «Final»; `circuitFor` igual en dos llamadas y nunca `'alonso'` fuera de la final; `deadlineWinner` por ELO y desempate por cabeza.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implementar. **Step 4:** `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Commit `feat(torneo): cuadro con cabezas de serie y exenciones`.

### Task 3: Datos y reglas de Firestore

**Files:**
- Create: `src/core/tournaments.ts`; Test: `tests/rules/tournaments.test.ts` (emuladores, mismo arnés que `tests/rules/challenges-matches.test.ts`)
- Modify: `firestore.rules`, `src/core/types.ts` (`TournamentDoc`, `EntryDoc`, `SlotDoc`), `src/core/challenges.ts` (`acceptChallenge`: si el reto trae `options.tournament` y `options.slot`, en la misma transacción anota `matchId` en el cruce).

**Interfaces:**
- Consumes: Task 2 entero.
- Produces (todas con `fb: FirebaseHandles = getDefaultFirebase()` al final):
  - `createTournament(name: string, signupDays: number, roundDays: number): Promise<string>` (admin)
  - `joinTournament(tid)`, `leaveTournament(tid)` (propio, en `signup`)
  - `closeAndDraw(tid): Promise<void>` (admin; lee inscritos y sus ELO de carreras, `drawBracket`, crea los cruces en un lote, pasa a `running` con `size`; si un cruce de la segunda ronda queda completo por exenciones, le pone `startedAt` y `deadline`)
  - `watchOpenTournament(cb: (t: TournamentWithId | null) => void): () => void`, `watchSlots(tid, cb)`, `watchEntries(tid, cb)`, `listFinishedTournaments(): Promise<TournamentWithId[]>`
  - `advanceByRace(tid, sid): Promise<void>` (lee la partida anotada; si terminó con ganador, escribe `winner`/`how: 'race'` y coloca al ganador en `nextOf`; si es la final, `finished` + `champion`; idempotente: si ya hay `winner`, no hace nada)
  - `advanceByDeadline(tid, sid)`, `adminSetWinner(tid, sid, uid)`, `cancelTournament(tid)` (admin)
  - `tournamentChallengeOptions(tid, slot): Record<string, string>` → `{ circuit, tournament, slot }`
- Reglas (`match /tournaments/{tid}` y subcolecciones), con las condiciones del spec y la Global Constraint: crear/cerrar/sortear/cancelar/fijar a mano solo admin; inscribirse/borrarse solo el propio y en `signup`; `matchId` del cruce solo en el lote de aceptar un reto de ese cruce (partida nueva con `options.tournament == tid`, `options.slot == sid`, `options.circuit == circuit`, `players` = [a, b] en cualquier orden) o, si la anotada terminó en empate, otra nueva; `winner` con `how: 'race'` solo con la partida anotada en `finished`/`applied` y ganador no empate según sus `reports`; `how: 'deadline'` según la Global Constraint; colocar al ganador en el cruce siguiente solo en el mismo lote y en el lado que toca (`getAfter`); `finished` + `champion` solo si la final queda decidida en el mismo lote. El reto de un cruce lo puede enviar solo un jugador del cruce, al otro, mientras el cruce está pendiente (validar en `validNewChallenge` cuando `options.tournament` existe).

- [ ] **Step 1: Tests de reglas que fallan** (`npm run test:rules`), uno por transición permitida y uno por cada rechazo del Review Focus: crear torneo (admin sí, otro no); apuntarse/borrarse (propio sí, ajeno no, en `running` no); sortear (admin sí); reto de cruce de un no-jugador → rechazado; aceptar reto de cruce anota `matchId`; avance por carrera correcto; avance con partida de otro cruce/otro circuito/en disputa/empate → rechazado; plazo antes de tiempo → rechazado; plazo con partida anotada → rechazado; plazo eligiendo al de menos ELO → rechazado; colocar al ganador en el lado equivocado → rechazado; final decide campeón; dos `advanceByRace` seguidos → el segundo no cambia nada.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implementar reglas y `tournaments.ts` (transacciones donde haya lectura + escritura). **Step 4:** `npm run test:rules` y `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Commit `feat(torneo): datos y reglas de Firestore del torneo`.

### Task 4: Interfaz del torneo

**Files:**
- Create: `src/ui/screens/tournament.ts` (cuadro), `src/ui/components/tournament-card.ts` (tarjeta del menú); Tests: `tests/ui/screens/tournament.test.ts`, `tests/ui/components/tournament-card.test.ts`
- Modify: `src/ui/router.ts` (ruta `torneo` con `id`; mantenerla al recargar como `analisis`), `src/ui/app.ts`, `src/ui/screens/menu.ts` (tarjeta), `src/ui/screens/admin.ts` (sección «Torneo»: crear con nombre/días; con torneo en `signup`, lista de inscritos y «Cerrar inscripción y sortear»; en `running`, cruces pendientes con «Fijar ganador» y «Cancelar torneo»), `src/ui/screens/result.ts` (al terminar una partida con `options.tournament`, llamar a `advanceByRace` y mostrar «Ver cuadro»), `src/ui/styles.css`.

**Interfaces:**
- Consumes: Task 3 (`watchOpenTournament`, `watchSlots`, `watchEntries`, `join/leave`, `advanceByRace`, `advanceByDeadline`, `adminSetWinner`, `closeAndDraw`, `createTournament`, `cancelTournament`, `tournamentChallengeOptions`), Task 2 (`roundName`, `roundsOf`), `startChallengeFlow` con `options` (envío directo).
- Produces: `mountTournamentCard(el, { uid, users })`; `mountTournament(container, { tid, uid })`.
- La tarjeta: en `signup` → nombre, plazo, inscritos y «Me apunto»/«Me borro»; en `running` con un cruce mío pendiente → texto exacto de la Global Constraint + «Retar» (si el rival está conectado; si no, «Beto no está conectado») + «Pasar por plazo» cuando vence; con partida anotada terminada y sin avance escrito → llama a `advanceByRace`; con abandono pendiente → texto de la Global Constraint; siempre «Ver cuadro». Sin torneo abierto → no se muestra.
- La pantalla del cuadro: rondas en columnas con su nombre, cada cruce con avatares y nombres (o «—»), circuito, estado y `how` («exento», «por plazo», «decidido por el admin»), resaltando el mío; en iPhone desplazamiento horizontal con «scroll-snap» por ronda.

- [ ] **Step 1: Tests que fallan:** tarjeta en cada estado (inscripción, mi cruce con tiempo, plazo vencido, abandono pendiente, eliminado → solo «Ver cuadro», torneo cancelado → nada); textos de días/horas; «Retar» llama a `startChallengeFlow` con `tournamentChallengeOptions`; cuadro con 16 plazas pinta 4 columnas con sus nombres y las exenciones; admin crea/cierra/fija ganador/cancela (con datos falsos).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implementar. **Step 4:** `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Commit `feat(torneo): tarjeta del menú, cuadro y gestión del admin`.

### Task 5: Campeón 🏆

**Files:**
- Create: `src/ui/champion.ts` (fuente única: `watchChampion(cb: (uid: string | null) => void)` del último torneo `finished`, y `withTrophy(name: string, uid: string, champion: string | null): string`); Test: `tests/ui/champion.test.ts`
- Modify: donde se pintan nombres de jugadores en menú, amigos, ranking, perfil y VS (buscar el punto común si existe; si no, cada pantalla) y `src/ui/screens/profile.ts` (lista «Campeón de: …» con `listFinishedTournaments`).

- [ ] **Step 1: Tests que fallan:** `withTrophy('Ana','ana','ana')` → «Ana 🏆»; otro uid → «Ana»; el perfil del campeón lista «Campeón de: Copa de Navidad (dic 2026)»; al terminar un torneo nuevo el 🏆 pasa al nuevo campeón.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implementar. **Step 4:** `npx vitest run`, `npx tsc --noEmit` → verde.
- [ ] **Step 5:** Commit `feat(torneo): trofeo del campeón`.

### Task 6: e2e y capturas

**Files:**
- Create: `e2e/torneo.e2e.mjs` (arranque de usuarios/emuladores copiado de `e2e/racing.e2e.mjs`; `localStorage['rc-laps'] = '1'` para carreras cortas)

- [ ] **Step 1:** Escenario con emuladores (`npx firebase emulators:exec --only auth,firestore,database "node e2e/torneo.e2e.mjs"`): el admin crea «Copa de prueba»; 3 usuarios ficticios se apuntan desde la tarjeta del menú; el admin cierra y sortea → la cabeza 1 aparece exenta en la final; los otros dos ven «Semifinal: te toca contra …», uno reta, corren 1 vuelta en el circuito del cruce y el ganador aparece en la final del cuadro sin intervención; la final en GP Fernando Alonso la decide el admin con «Fijar ganador» → torneo terminado y 🏆 junto al nombre del campeón en el menú.
- [ ] **Step 2:** Capturas (iPhone 13 y escritorio) de la tarjeta del menú, el cuadro y el circuito GP Fernando Alonso en carrera, en el workspace del plan, `shots/`. Mirarlas.
- [ ] **Step 3:** Ejecutar también `e2e/racing.e2e.mjs` con emuladores → verde.
- [ ] **Step 4:** Commit `test(e2e): torneo de carreras de principio a fin`.
