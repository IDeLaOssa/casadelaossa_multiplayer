# Air hockey: autoridad del disco por mitades — plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el disco no atraviese el mazo del invitado por el lag: los choques los calcula siempre el navegador del jugador que golpea.

**Architecture:** Hoy el anfitrión simula todo y el mazo del invitado le llega con 200–300 ms de retraso (red + suavizado de 100 ms + interpolación de 100 ms en el invitado). Pasa a un modelo simétrico: el disco lo simula el lado en cuya mitad está («dueño»). Al cruzar la línea central, el dueño cede el disco con su estado completo; el que lo recibe lo adelanta según la latencia medida. Cada lado mueve su mazo en local y manda su posición. El anfitrión sigue siendo la autoridad del marcador, del final y de la reanudación tras recargar.

**Tech Stack:** TypeScript, Vitest (reloj falso y `createLocalSession`, como `tests/games/airhockey/controller.test.ts`).

**Origen:** queja de uso real («el disco a veces atravesaba mi muñeco cuando me retaban; cuando retaba yo iba bien»). Spec §5.3 / §9.5 (`docs/superpowers/specs/2026-12-15-minijuegos-design.md`): este plan cambia «el anfitrión es autoritativo sobre el disco» por «cada lado es autoritativo en su mitad»; actualizar §9.5 en el mismo commit.

## Global Constraints

- `PUCK_MAX_SPEED = 1150` (antes 1500). Nada más de la física cambia.
- API pública sin cambios: `startAirHockey(session, toWorld, onFrame, clock?, opts?)` → `{ ready(), stop() }`, el mismo `View`. `index.ts`, `render.ts` y la e2e no deberían necesitar cambios (salvo el valor de velocidad si alguna lo usa).
- Se conserva todo lo que ya funciona: `ready()` antes de saludar, «Esperando al rival…» tras 3 s de silencio, pausa con pestaña oculta y mientras el rival calla, `MAX_STEPS_PER_TICK`, recarga del anfitrión con `epoch` + `resume` anclado a sessionStorage, instantáneas finales reenviadas, el invitado termina al ver `over`, `finish({ winner, score: 'host-guest' })`.
- Validación estricta de todos los mensajes (`parseMsg`), números finitos, coordenadas a 1 decimal en la red (velocidades también a 1 decimal: ahora sí viajan).
- Comentarios y mensajes de commit en español; commits con las líneas `Co-Authored-By` / `Claude-Session` de la sesión.

## Review Focus

1. Traspaso perdido (relé con pérdidas, mensaje caído): ningún lado se queda sin dueño ni con dos dueños más de lo que tarda un reenvío.
2. Golpe justo en la línea central (los dos mazos tocan el disco a la vez): el disco no se duplica ni se congela.
3. Gol en la portería de arriba (mitad del invitado): cuenta una sola vez aunque el aviso se repita o llegue tarde, y el marcador del invitado se actualiza al instante.
4. Recarga de cualquiera de los dos a mitad de punto: el disco sigue y nadie se queda esperando un traspaso que no llegará.
5. Lag alto (relé, 150 ms): el disco que llega a tu mitad aparece adelantado por la latencia, sin atravesar tu mazo.

---

## Diseño (lo decide el plan; el implementador no lo cambia sin avisar)

**Dueño del disco y `hseq`.** Contador de traspasos `hseq` (entero ≥ 0). Dueño de `hseq = h`: `kickoffOwner` si `h` es par, el otro si es impar, donde `kickoffOwner` es el lado que tenía el disco al empezar el punto. Para no depender de la paridad entre puntos, cada mensaje de estado lleva explícito `own: Side` junto a `hseq`; gana siempre el estado con mayor `hseq` (empate: no cambia nada).

**Simulación local.** Los dos lados ejecutan el bucle a 60 Hz con pasos fijos (`step` de `physics.ts`).
- Mi mazo: el objetivo local (`clampToHalf`) sin retraso.
- Mazo rival: el último recibido. Para chocar se usa la última posición conocida; para dibujar, interpolado con un retraso de 50 ms en p2p y 100 ms en relé.
- Disco:
  - **Si soy dueño:** lo simulo con `step`.
  - **Si no:** lo estimo a partir del último estado del dueño, avanzado `latencia` ms solo con paredes y fricción, sin mazos. Se dibuja corrigiendo el error poco a poco (25 % por tick; salto directo si el error es mayor de 80 u).

**Traspaso.** Cuando, simulando como dueño, el centro del disco cruza `y = TABLE_H/2` hacia la mitad rival:
1. `hseq += 1` y `own = rival`.
2. Mando en el acto un `st` con el disco completo (`x, y, vx, vy`).
3. A partir de ahí repito ese mismo estado de traspaso en cada `st` hasta ver al rival con `hseq ≥` el mío.

El que recibe un `st` con `hseq` mayor y `own = yo`:
1. Toma el disco.
2. Lo adelanta `latencia` ms con `step`, con su mazo incluido y en pasos fijos, como mucho `MAX_STEPS_PER_TICK × 3`.
3. Desde ahí lo simula.

Si un `st` trae `hseq` mayor y `own = rival`, adopto su estado (`hseq`, disco) como no dueño: así se resuelve también una recarga.

**Latencia.**
- `hi` lleva `ts` (`clock.now()` del emisor); el otro responde enseguida `ho` con el mismo `ts`.
- `rtt = now − ts`. Se guarda una media móvil (α = 0,2).
- `latencia = clamp(rtt/2, 0, 250)`.
- `hi` sigue saliendo cada 1000 ms. Se añade uno extra a los 200 ms de `ready()` para tener pronto la primera medida.

**Goles y marcador.** Un gol solo puede pasar en la mitad del dueño: la portería de abajo está en la mitad del anfitrión y la de arriba en la del invitado.
- **El dueño detecta el gol:**
  1. Pausa local `GOAL_PAUSE_MS`.
  2. Recoloca el disco en su posición de saque, porque saca el que encaja: el disco sigue siendo suyo.
  3. Incrementa `gseq`.
- **Lo hace el anfitrión:** suma el gol y lo manda en `st` (`score`, `gseq`, `pauseMs`, `over`).
- **Lo hace el invitado:**
  1. Manda `{t:'goal', gseq}` en cada `st` hasta que el `score` del anfitrión lo refleje.
  2. Mientras tanto se muestra el marcador del anfitrión más los goles pendientes.
- **El anfitrión suma un `gseq` del invitado una sola vez.** Lleva `lastGuestGseq`. El `gseq` del invitado empieza en `Date.now()` para que una recarga del invitado no repita números ya vistos.
- **Final:** lo decide el anfitrión cuando el marcador llega a `winGoals()`. Igual que ahora: instantáneas finales reenviadas, y el invitado termina al ver `over`.

**Mensajes** (`protocol.ts`, `parseMsg` estricto):
- `st`, de cada lado, cada `SEND_EVERY = { p2p: 2, relay: 4, store: 4 }` ticks; el traspaso y el gol propio se mandan en el acto. Campos: `{ t:'st', seq, m:{x,y}, hseq, own, p?:{x,y,vx,vy} }`.
  - `p` va solo si soy dueño o si estoy repitiendo un traspaso.
  - El anfitrión añade `epoch, score, pauseMs, over`.
  - El invitado añade `g?: gseq` si tiene goles sin confirmar.
- `hi {ts}`, `ho {ts}`, y `resume` como ahora.

**Recarga del anfitrión.** Se mantienen `epoch` y `resume` con las marcas de sessionStorage. El anfitrión recién nacido empieza con `hseq = 0` y `own = 'host'`. Si el invitado trae un `hseq` mayor, se adopta su estado según la regla de arriba, sin código especial.

**Pausa.** Con la pestaña oculta, mientras el rival calla o durante `pauseMs`, el dueño no avanza el disco. Si la pestaña oculta es la del dueño, el disco se queda quieto para los dos.

---

### Task 1: Autoridad por mitades y velocidad 1150

**Files:**
- Modify: `src/games/airhockey/config.ts` (`PUCK_MAX_SPEED = 1150`), `src/games/airhockey/controller.ts`, `src/games/airhockey/protocol.ts`, `src/games/airhockey/interp.ts` (lo que haga falta para interpolar el mazo rival con retraso variable), `docs/superpowers/specs/2026-12-15-minijuegos-design.md` §9.5.
- Test: `tests/games/airhockey/controller.test.ts` (se reescribe lo que dependa del modelo antiguo; lo demás se conserva), `tests/games/airhockey/protocol.test.ts` si existe o dentro del de controlador, `tests/games/airhockey/config.test.ts`.

**Interfaces:**
- Consumes: `step`, `clampToHalf`, `initialWorld` de `physics.ts` (sin cambios de firma).
- Produces: la misma API pública que hoy (ver Global Constraints).

- [ ] **Step 1: Tests nuevos** (reloj falso, `createLocalSession({sync:true})` y una red de pruebas con latencia configurable: los mensajes se entregan `L` ms después, y `drop` para perderlos):
  - `el invitado golpea el disco en su mitad con su mazo local aunque haya 150 ms de lag`: disco hacia la mitad del invitado, el mazo del invitado en su trayectoria; el disco rebota en la vista del invitado y luego en la del anfitrión, y nunca está a menos de `PUCK_R + MALLET_R − 2` del centro del mazo del invitado en la vista del invitado.
  - `traspaso al cruzar el centro: el otro lado pasa a ser dueño y lo adelanta por la latencia`.
  - `traspaso perdido: se repite hasta que el otro lo confirma` (`drop` del primer `st` de traspaso).
  - `gol en la portería de arriba: cuenta una vez aunque el aviso se repita` y `el invitado lo ve en su marcador antes de la confirmación`.
  - `recarga del invitado a mitad de punto: adopta el estado del anfitrión y el juego sigue`.
  - `recarga del anfitrión: resume conserva el marcador` (adaptar el test que ya existe).
  - `rtt medido con hi/ho`.
  - `parseMsg rechaza st con números no finitos, own desconocido o hseq negativo`.
  - `config`: `PUCK_MAX_SPEED === 1150`.
- [ ] **Step 2:** `npx vitest run tests/games/airhockey` → los nuevos FALLAN.
- [ ] **Step 3:** Implementar según el diseño. Si un test antiguo de `controller.test.ts` describe el modelo de anfitrión autoritativo (p. ej. suavizado del objetivo del invitado, `seq` de entradas), se sustituye por el equivalente nuevo; los de espera, pestaña oculta, `ready`, final y `resume` se conservan.
- [ ] **Step 4:** `npm test` completo verde, `npx tsc --noEmit` limpio, `npm run build` OK.
- [ ] **Step 5:** e2e `npx firebase emulators:exec --only auth,firestore,database "node e2e/airhockey.e2e.mjs"` → 4/4 (p2p y relé).
- [ ] **Step 6:** Commit `fix(air hockey): cada lado manda en el disco en su mitad; velocidad máxima 1150`.
