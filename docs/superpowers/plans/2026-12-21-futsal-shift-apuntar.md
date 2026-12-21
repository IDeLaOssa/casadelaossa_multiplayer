# Fútbol sala: Shift contextual y apuntar con el ratón — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En ordenador, Shift regatea con balón y roba sin él, y el ratón desvía el chute hasta 20° respecto al encare.

**Architecture:** El teclado mapea Shift a las dos acciones (`dribble` y `steal`); la física ya filtra por posesión. El puntero del ratón se convierte a coordenadas de pantalla del campo en `index.ts`, el lector de entrada lo pasa al mundo y viaja en `PlayerInput.aim`; una función pura `shotDir` limita el desvío y la usan tanto `kick` como la flecha.

**Tech Stack:** TypeScript, Vitest (jsdom), Phaser 3 (solo dibujo).

**Spec:** `docs/superpowers/specs/2026-12-21-futsal-shift-apuntar-design.md`

## Global Constraints

- Ángulo máximo de desvío: `AIM_MAX_DEG = 20` en `src/games/futsal/config.ts`.
- Si el puntero está a más de 90° del encare, o no hay puntero (`aim === null`), el chute sale recto (`fx, fy`).
- Solo ratón (`pointerType === 'mouse'`). El móvil no cambia: el botón táctil «Regate» solo regatea y «Robar» solo roba.
- Q sigue robando.
- Texto de ayuda exacto: `Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Apuntar: ratón · Regate / Robar: Shift`
- Nada nuevo viaja por la red (no se toca `protocol.ts`).
- Textos de UI y comentarios en español; tests con nombres ficticios.

## Review Focus

- Shift pulsado con balón: regatea y NO deja un robo pendiente para cuando pierda el balón (la física consume el contador `steal` aunque no robe) — test en Task 1.
- Botón táctil «Regate» sin balón: no roba — test en Task 1 (el teclado es el único que mapea a las dos).
- Puntero exactamente en el borde de los 90° o sobre el propio jugador (vector nulo): chute recto, sin NaN — test en Task 2.
- Invitado (`guest`): el apuntado respeta el giro de 180° de la pantalla — test en Task 2.
- Un toque con el dedo sobre el campo no fija `aim` — test en Task 2.

---

### Task 1: Shift contextual

**Files:**
- Modify: `src/input/keyboard-mouse.ts`, `src/games/futsal/index.ts` (texto de ayuda, sin la parte de «Apuntar: ratón» hasta Task 2 — ver nota)
- Test: `tests/input/keyboard-mouse.test.ts`, `tests/games/futsal/physics.test.ts`

**Interfaces:**
- Produces: `KEY_ACTIONS` pasa a `Record<string, InputAction[]>`; `ShiftLeft`/`ShiftRight` → `['dribble', 'steal']`, `KeyQ` → `['steal']`, el resto con un solo elemento.

- [ ] **Step 1: Tests que fallan**
  - `keyboard-mouse.test.ts` › `'Shift activa a la vez dribble y steal'`: keydown `ShiftLeft` → `get('dribble') === 1` y `get('steal') === 1`; keyup → ambos 0. Igual con `ShiftRight`. `KeyQ` → `steal` 1, `dribble` 0.
  - `physics.test.ts` › `'Shift con balón regatea y no deja robo pendiente'`: el dueño recibe una entrada con `dribble` y `steal` subidos a la vez → `state === 'dribble'`; después pierde el balón y en pasos siguientes con los mismos contadores su `state` nunca pasa a `'steal'`.
  - `physics.test.ts` › `'Shift sin balón roba'`: jugador sin balón con `dribble` y `steal` subidos → `state === 'steal'` y no `'dribble'`.
- [ ] **Step 2:** `npx vitest run tests/input/keyboard-mouse.test.ts tests/games/futsal/physics.test.ts` → FAIL en el primero (los de física pueden pasar ya: documentan el comportamiento del que depende el cambio).
- [ ] **Step 3:** Cambiar el mapa y `pressed()` en `keyboard-mouse.ts`. En `index.ts`, el texto `fs-help-keys` pasa a `Mover: WASD o flechas · Chutar: Espacio (mantén para cargar) · Regate / Robar: Shift`.
- [ ] **Step 4:** `npx vitest run` y `npx tsc --noEmit` → todo verde (si algún test o e2e comprueba el texto antiguo de ayuda, actualizarlo).
- [ ] **Step 5:** Commit `feat(futbol): Shift regatea con balón y roba sin él`.

Nota: Task 2 añade «Apuntar: ratón · » al texto final de la Global Constraint.

### Task 2: Apuntar con el ratón

**Files:**
- Modify: `src/games/futsal/config.ts`, `types.ts`, `physics.ts`, `input.ts`, `controller.ts`, `render.ts`, `index.ts`
- Test: `tests/games/futsal/physics.test.ts`, `controller.test.ts`, `render.test.ts`, `module.test.ts`

**Interfaces:**
- Consumes: Task 1 (nada de código; el texto de ayuda).
- Produces:
  - `AIM_MAX_DEG = 20` (`config.ts`).
  - `PlayerInput` gana `aim: Vec | null` (punto del MUNDO al que apunta el ratón). `IDLE` y cualquier `PlayerInput` literal llevan `aim: null`.
  - `export function shotDir(p: { x: number; y: number; fx: number; fy: number }, aim: Vec | null): Vec` en `physics.ts`: vector unitario; recto si `aim` es null, si el vector al puntero es nulo o si forma más de 90° con el encare; si no, el ángulo del puntero limitado a ±`AIM_MAX_DEG` alrededor del encare.
  - `kick` usa `shotDir(p, input.aim)` en lugar de `(p.fx, p.fy)`.
  - `createInputReader` devuelve `aim`: si `input.hasPointer?.()` y hay `aimX/aimY` válidos (en coordenadas de pantalla del campo, sin márgenes), `screenToWorld({x: aimX, y: aimY}, mySide)`; si no, `null`.
  - `FsView` gana `aim: Vec | null` (mi apuntado, mundo) y la flecha de `render.ts` usa `worldDirToScreen(...shotDir(p, view.aim), mySide)`.
  - En `index.ts`, la entrada que recibe `startFutsal` sobreescribe `aimX`/`aimY`/`hasPointer` con el último `pointermove`/`pointerdown` de `pointerType === 'mouse'` sobre `pitchBox`, convertido con el rectángulo del `<canvas>`: `sx = (clientX − rect.left) / rect.width · (SCREEN_W + 2·PITCH_MARGIN.x) − PITCH_MARGIN.x`, `sy = (clientY − rect.top) / rect.height · (SCREEN_H + PITCH_MARGIN.top + PITCH_MARGIN.bottom) − PITCH_MARGIN.top`. Sin evento de ratón aún → `hasPointer` false.

- [ ] **Step 1: Tests que fallan** (`physics.test.ts`, `describe('shotDir')`)
  - sin `aim` → `{x: fx, y: fy}`.
  - puntero a 10° del encare → ángulo resultante 10° (±1e-9).
  - puntero a 45° a cada lado → ±20°.
  - puntero a 100° → recto; puntero sobre el jugador (vector nulo) → recto, sin NaN.
  - `'kick usa shotDir'`: con carga y puntero a 45°, al soltar, la dirección de `(ball.vx − p.vx, ball.vy − p.vy)` forma 20° con el encare.
- [ ] **Step 2: Tests que fallan** (`controller.test.ts`, `describe('createInputReader')`)
  - con `hasPointer` false → `aim === null`.
  - host y guest: `aimX/aimY` en pantalla se convierten con `screenToWorld` (un caso por lado).
- [ ] **Step 3: Test que falla** (`render.test.ts` o donde se pruebe `shotArrow`): la punta de la flecha con `view.aim` a 45° sale girada 20° respecto a la del encare.
- [ ] **Step 4: Test que falla** (`module.test.ts`): un `pointermove` de ratón sobre el campo (con `getBoundingClientRect` del canvas simulado) llega como `aimX/aimY` de campo; un `pointerdown` con `pointerType: 'touch'` no activa `hasPointer`. El texto de ayuda es el exacto de la Global Constraint.
- [ ] **Step 5:** Run los cuatro ficheros → FAIL.
- [ ] **Step 6:** Implementar según Interfaces.
- [ ] **Step 7:** `npx vitest run` y `npx tsc --noEmit` → todo verde.
- [ ] **Step 8:** Comprobar en navegador (Playwright, escritorio 1280×800, `npm run dev` + emuladores si hace falta, o la página de desarrollo del fútbol `src/games/futsal/dev.ts` si existe una ruta): cargar el chute con el ratón desplazado y hacer una captura con la flecha girada. Guardarla en el workspace del plan.
- [ ] **Step 9:** Commit `feat(futbol): apuntar el chute con el ratón (±20°)`.
