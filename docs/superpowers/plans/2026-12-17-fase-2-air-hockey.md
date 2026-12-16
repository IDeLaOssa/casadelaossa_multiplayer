# Fase 2: Air hockey y red en tiempo real. Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Air hockey 1v1 jugable entre dos navegadores, sobre un canal de red en tiempo real (WebRTC DataChannel con relé de Realtime Database). Es el primer juego de acción y valida la red que usarán el fútbol sala, el baloncesto y las carreras.

**Architecture:**
- **Canal:** `createRealtimeChannel` implementa el `NetChannel` existente.
  - Desde el primer momento envía por un relé en RTDB.
  - En paralelo negocia WebRTC (señalización en RTDB). Cuando el DataChannel se abre, pasa a enviar por él.
  - Si WebRTC no se abre, se queda en el relé.
- **Sesión:** `createMatchSession` elige el canal según `GameModule.mode`.
- **Air hockey:**
  - Física pura y determinista (`physics.ts`).
  - Un controlador anfitrión/invitado sin dependencias de dibujo (`controller.ts`). El anfitrión simula a 60 Hz y manda instantáneas; el invitado manda su puntero e interpola.
  - Una capa de dibujo Phaser fina que se carga de forma diferida (`render.ts`).

**Tech Stack:** TypeScript, Vite 8, Vitest 5 (jsdom), Firebase JS SDK 13 (Realtime Database), Phaser 3.90, Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-15-minijuegos-design.md` (§5.1 a §5.3, §6, §9.5 y §12, fase 2).

## Global Constraints

- **Contrato:** los juegos no hablan con Firebase. Solo usan `MatchSession` (`src/core/contracts.ts`).
- **Entrada:** los juegos no leen el teclado ni el ratón directamente. Usan `session.input.get('aimX' | 'aimY' | …)`, que hoy produce `createKeyboardMouseInput`, en px del contenedor.
- **Modelo de red de acción:** anfitrión autoritativo. El anfitrión es el retador (`isHost`, `players[0]`). El invitado manda entradas unas 30 veces/s, el anfitrión manda instantáneas unas 20 veces/s y el invitado interpola. El movimiento propio del invitado es inmediato (predicción local).
- **Transporte:**
  - WebRTC DataChannel con STUN público (`stun:stun.l.google.com:19302`) y señalización por Realtime Database.
  - Relé por RTDB a unas 15 actualizaciones/s si la conexión directa no se abre en **10 s**.
  - Este plan va un paso más allá: el relé se usa desde el principio y WebRTC lo sustituye cuando abre. Así el «falla en 10 s» queda cubierto sin esperar.
- **Air hockey:** gana el primero a **7** goles. Cada jugador mueve su mazo con el ratón dentro de su mitad. Hay rebotes en las bandas y el anfitrión es autoritativo sobre el disco.
- **Desconexión:** la pérdida tras 30 s y el abandono ya existen (`match.ts`) y no se tocan.
- **Gráficos:** 2D plano y colorido, con formas propias y sin recursos de terceros. Todo el texto en español.
- **Phaser:** se carga de forma diferida (`import('phaser')`) solo al montar el air hockey. No entra en el chunk principal.
- **Sin Cloud Functions** (plan Spark).
- **Pruebas y commits:**
  - Después de cada tarea toda la suite queda en verde: `npm test`, `npm run test:rules` si cambian reglas, y `npx tsc --noEmit`.
  - Commits en español con el pie de atribución de la sesión.

## Review Focus

1. **Canal tras cerrar.** Después de `close()` no queda ningún listener de RTDB ni `RTCPeerConnection` abierto, `send` no hace nada y se borra el nodo propio `rtc/{matchId}/{uid}`. Tests en las tareas 1, 2 y 3.
2. **Un mensaje, una entrega.** Un mensaje enviado justo cuando se pasa del relé a WebRTC se entrega una sola vez y sin romper el estado: las instantáneas llevan `tick` y el invitado descarta las de un tick anterior al último aplicado. Test en la tarea 5.
3. **Disco atravesando el mazo.** A la velocidad máxima del disco (`PUCK_MAX_SPEED`), el disco no atraviesa un mazo ni una banda, gracias a los subpasos. Test en la tarea 4.
4. **Rival en silencio.** Si no llega nada del rival durante 3 s, aparece «Esperando al rival…» y la simulación se pausa en el anfitrión. Cuando vuelve, la partida sigue. El abandono a los 30 s lo sigue resolviendo `match.ts`. Test en la tarea 5.
5. **Resultado coherente.** Los dos lados llaman a `finish` con el mismo `score` (`"{golesAnfitrión}-{golesInvitado}"`) y ganadores complementarios, una sola vez cada uno. Así `reportsAgree` da `finished` y no `disputed`. Test en la tarea 5.

---

### Task 1: Relé RTDB y reglas `rtc`

**Files:**
- Create: `src/net/rtdb-relay.ts`
- Modify: `database.rules.json`
- Test: `tests/net/rtdb-relay.test.ts` (con un RTDB simulado) y `tests/rules/database.test.ts` (añadir un bloque `rtc`)

**Interfaces:**
- Produces:
  - `RTC_ROOT = 'rtc'`.
  - `createRelay(matchId: string, myUid: string, oppUid: string, fb?: FirebaseHandles): Relay`, con `type Relay = { send(data: unknown): void; onMessage(cb: (data: unknown) => void): () => void; close(): Promise<void> }`.
  - Envía con `push` a `rtc/{matchId}/{myUid}/relay` el valor `{ d: JSON.stringify(data) }`.
  - Escucha `onChildAdded` en `rtc/{matchId}/{oppUid}/relay`, con `JSON.parse` dentro de `try`. Un mensaje corrupto se ignora y se escribe en `console.error`.
  - Poda: borra sus propias entradas de más de **3000 ms**, guardando las claves que envió.
  - `close()` quita los listeners y hace `remove(rtc/{matchId}/{myUid})`.
- Reglas en `database.rules.json`, sección `rtc/$matchId/$uid`:
  - **Lectura:** cualquier usuario de la lista blanca (misma expresión que `status`).
  - **Escritura:** solo si `auth.uid === $uid` y está en la lista blanca.
  - **Hijos permitidos:**
    - `relay/$k`: `{ d: string ≤ 4000 }`;
    - `offer` y `answer`: string ≤ 20000;
    - `ice/$k`: string ≤ 2000;
    - cualquier otro hijo da `.validate: false`.
  - `$matchId.length <= 40`.

- [ ] **Step 1: Tests de reglas que fallan**

  `tests/rules/database.test.ts` › `describe('rtc')`:
  - `a` escribe `rtc/m1/a/relay/k1 = {d:'{}'}` → éxito;
  - `a` escribe en `rtc/m1/b/...` → fallo;
  - alguien que no está en la lista blanca escribe o lee → fallo;
  - `b` lee `rtc/m1/a` → éxito;
  - `d` de 4001 caracteres → fallo;
  - `rtc/m1/a/otro = 'x'` → fallo;
  - `offer` de 20001 caracteres → fallo;
  - `ice/k = 'x'` → éxito.

- [ ] **Step 2: Comprobar que fallan.** Run: `npm run test:rules`. Expected: FAIL en el bloque `rtc`.

- [ ] **Step 3: Tests unitarios del relé que fallan**

  Con `firebase/database` mockeado (`push`, `onChildAdded`, `remove`, `ref`, `set`) y `vi.useFakeTimers()`:
  - `send({a:1})` hace `push` con `{d:'{"a":1}'}` bajo `rtc/m1/me/relay`;
  - un `child_added` del rival con `{d:'{"b":2}'}` llama al oyente con `{b:2}`;
  - un `d` corrupto no lanza ni llama al oyente;
  - tras 3500 ms se borran las claves de hace más de 3000 ms;
  - `close()` desuscribe, hace `remove(rtc/m1/me)`, y un `send` posterior no hace `push`.

- [ ] **Step 4: Implementar** `src/net/rtdb-relay.ts` y las reglas.

- [ ] **Step 5: Verificar.** Run: `npm test && npm run test:rules && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 6: Commit.** `git commit -m "feat(red): relé por Realtime Database y reglas rtc"`

---

### Task 2: Transporte WebRTC con señalización RTDB

**Files:**
- Create: `src/net/webrtc.ts`
- Test: `tests/net/webrtc.test.ts`

**Interfaces:**
- Consumes: las rutas `rtc/{matchId}/{uid}/{offer|answer|ice}` de la Task 1.
- Produces:
  - `STUN_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]`.
  - `createWebRtc(p: { matchId: string; myUid: string; oppUid: string; isHost: boolean; fb?: FirebaseHandles; makePeer?: (cfg: RTCConfiguration) => RTCPeerConnection }): PeerLink`.
  - `type PeerLink = { isOpen(): boolean; onOpen(cb: () => void): () => void; send(data: unknown): void; onMessage(cb: (data: unknown) => void): () => void; close(): void }`.
- Negociación:
  - El anfitrión crea el DataChannel `'game'` (`ordered: true`), hace `createOffer`/`setLocalDescription` y escribe `offer` (JSON de la descripción).
  - El invitado escucha la `offer` del anfitrión, contesta y escribe `answer`.
  - Cada lado empuja sus candidatos ICE a `ice/`.
  - Cada lado aplica los del rival, encolando los que llegan antes de tener la descripción remota.
  - `send` solo actúa con el canal `open` y serializa con JSON. Un mensaje corrupto se ignora.
  - `close()` cierra el canal y el peer y quita los listeners de RTDB. No borra el nodo, eso lo hace el canal en la Task 3.

- [ ] **Step 1: Tests que fallan**

  Usar un `FakePeer` inyectado por `makePeer` (con métodos espía, `createDataChannel` y `ondatachannel`) y RTDB mockeado:
  - el anfitrión escribe `offer` tras `setLocalDescription`;
  - el invitado, al recibir la `offer`, llama a `setRemoteDescription` y luego escribe `answer`;
  - un ICE que llega antes de la descripción remota se aplica después de `setRemoteDescription`;
  - `onOpen` se dispara cuando el canal se abre, y `isOpen()` pasa a true;
  - un mensaje JSON llega parseado;
  - `close()` llama a `pc.close()` y quita los listeners;
  - el `onOpen` de después no dispara.

- [ ] **Step 2: Comprobar que fallan.** Run: `npx vitest run tests/net/webrtc.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implementar** `src/net/webrtc.ts`.

- [ ] **Step 4: Verificar.** Run: `npm test && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(red): transporte WebRTC con señalización por RTDB"`

---

### Task 3: Canal en tiempo real y elección de canal en la sesión

**Files:**
- Create: `src/net/realtime-channel.ts`
- Modify:
  - `src/core/contracts.ts`: solo añadir el método opcional.
  - `src/core/session.ts`: elegir el canal.
  - `src/ui/screens/match.ts`: solo si hace falta pasar el modo.
- Test: `tests/net/realtime-channel.test.ts` y `tests/core/session.test.ts` (nuevo, o ampliar el existente)

**Interfaces:**
- Consumes: `createRelay` (Task 1) y `createWebRtc` (Task 2).
- Produces:
  - En `NetChannel`, añadir `transport?(): 'p2p' | 'relay' | 'store'`. El canal de Firestore devuelve `'store'`.
  - `createRealtimeChannel(p: { matchId: string; myUid: string; oppUid: string; isHost: boolean; fb?: FirebaseHandles; deps?: { relay?: typeof createRelay; webrtc?: typeof createWebRtc } }): NetChannel`.
    - `send`: por WebRTC si `isOpen()`, por el relé si no.
    - `onMessage`: entrega lo que llega por cualquiera de los dos como `'opponent'`. No reproduce historial.
    - `history()`: resuelve `[]`.
    - `transport()`: `'p2p'` con el DataChannel abierto y `'relay'` en el resto de casos.
    - `close()`: cierra los dos transportes.
    - Forzar el relé: si `import.meta.env.VITE_USE_EMULATORS === 'true'` y `localStorage.getItem('net-force-relay') === '1'`, no crea WebRTC. Sirve para la e2e.
  - `createMatchSession(…)` gana el parámetro `mode: 'realtime' | 'turns'` (después de `match`):
    - `'turns'` usa `createFirestoreChannel`, igual que ahora;
    - `'realtime'` usa `createRealtimeChannel` con `oppUid = opponent.uid` e `isHost`.
    - `match.ts` le pasa `module.mode`.

- [ ] **Step 1: Tests que fallan** (con dependencias falsas inyectadas)
  - Antes de abrir, `send` va al relé. Tras `onOpen`, va a WebRTC y `transport()` es `'p2p'`.
  - Los mensajes de cualquiera de los dos transportes llegan a `onMessage` con `from === 'opponent'`.
  - `close()` cierra los dos, y un `send` posterior no llega a ninguno.
  - Con la marca `net-force-relay` en modo emuladores no se crea WebRTC.
  - `createMatchSession` con `'realtime'` crea un canal en tiempo real. Con `'turns'` crea el de Firestore, y el test de ajedrez existente sigue pasando.

- [ ] **Step 2: Comprobar que fallan.** Run: `npx vitest run tests/net/realtime-channel.test.ts tests/core`. Expected: FAIL.

- [ ] **Step 3: Implementar.**

- [ ] **Step 4: Verificar.** Run: `npm test && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(red): canal en tiempo real (WebRTC con relé) y elección por modo de juego"`

---

### Task 4: Física del air hockey

**Files:**
- Create: `src/games/airhockey/config.ts`, `src/games/airhockey/physics.ts`
- Test: `tests/games/airhockey/physics.test.ts`

**Interfaces:**
- Produces (`config.ts`), en unidades del mundo, con el eje y hacia abajo:
  - `TABLE_W = 500`, `TABLE_H = 900`, `GOAL_W = 170`;
  - `PUCK_R = 18`, `MALLET_R = 34`;
  - `PUCK_MAX_SPEED = 1500` (u/s), `MALLET_MAX_SPEED = 2200` (u/s);
  - `FRICTION_PER_S = 0.6` (la velocidad se multiplica por `FRICTION_PER_S ** dt`);
  - `WALL_E = 0.9`, `MALLET_E = 0.95`;
  - `TICK_HZ = 60`, `SUBSTEPS = 4`;
  - `WIN_GOALS = 7`, `GOAL_PAUSE_MS = 1000`, `START_PAUSE_MS = 1000`.
  - Valores iniciales que se ajustan probando.
- Produces (`physics.ts`):
  - `type Vec = { x: number; y: number }`.
  - `type Body = Vec & { vx: number; vy: number }`.
  - `type Side = 'host' | 'guest'`. El anfitrión defiende la portería de abajo (y = `TABLE_H`) y el invitado la de arriba (y = 0).
  - `type World = { puck: Body; mallets: Record<Side, Body>; score: Record<Side, number>; pauseMs: number; tick: number; over: Side | null }`.
  - `initialWorld(): World`: disco en el centro y quieto; mazos a 0,15·`TABLE_H` del fondo de su campo; `pauseMs = START_PAUSE_MS`.
  - `clampToHalf(side: Side, target: Vec): Vec`: dentro de la mesa, a `MALLET_R` de las bandas, y en su mitad (sin cruzar y = `TABLE_H`/2 ± `MALLET_R`).
  - `step(w: World, targets: Record<Side, Vec>, dt: number): { world: World; goal: Side | null }`:
    - pura, sin mutar la entrada;
    - cada mazo se acerca a su objetivo limitado por `MALLET_MAX_SPEED`, y su velocidad es (nueva − vieja)/dt;
    - el disco se integra en `SUBSTEPS` con colisiones contra las bandas (salvo el hueco de la portería) y contra los mazos;
    - choque disco-mazo: se separa el disco por la normal; si la velocidad relativa va hacia dentro, `v -= (1+MALLET_E)·(v_rel·n)·n`; después se limita a `PUCK_MAX_SPEED`;
    - gol cuando el disco cruza por completo la línea de fondo dentro del hueco. Marca el lado contrario al que defiende esa portería;
    - tras un gol: `score++`, el disco se coloca quieto en el centro de la mitad de quien encajó, y `pauseMs = GOAL_PAUSE_MS`;
    - si un marcador llega a `WIN_GOALS`, `over` es ese lado;
    - con `pauseMs > 0` solo se mueven los mazos y se descuenta la pausa;
    - con `over` no cambia nada.

- [ ] **Step 1: Tests que fallan**
  - `clampToHalf('host', {x: -50, y: 10})` → `x === MALLET_R` e `y >= TABLE_H/2 + MALLET_R`.
  - El mazo no supera `MALLET_MAX_SPEED`: con el objetivo a 1000 u y dt = 1/60, avanza como mucho 2200/60.
  - Rebote en la banda izquierda: con `vx = -500`, cerca de x = `PUCK_R`, tras unos ticks `vx > 0` y |vx| ≈ 500·`WALL_E`·fricción.
  - Gol arriba: el disco entra por el hueco hacia y < 0 → `goal === 'host'`, `score.host === 1`, el disco queda en la mitad del invitado (y < `TABLE_H`/2) y `pauseMs === GOAL_PAUSE_MS`.
  - Fuera del hueco (x = 20) rebota y no hay gol.
  - Sin atravesar: el disco a `PUCK_MAX_SPEED` directo contra un mazo quieto a 40 u → tras 1 tick el disco no está al otro lado del mazo.
  - Un mazo en movimiento golpea el disco quieto → el disco sale en la dirección del mazo con |v| ≤ `PUCK_MAX_SPEED`.
  - El 7.º gol pone `over` y los `step` siguientes devuelven el mismo marcador.
  - Con pausa, el disco no se mueve y la pausa baja.
  - `step` no muta su entrada (`structuredClone` antes y después, `toEqual`).

- [ ] **Step 2: Comprobar que fallan.** Run: `npx vitest run tests/games/airhockey/physics.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implementar.**

- [ ] **Step 4: Verificar.** Run: `npm test && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(air hockey): física determinista de mesa, disco y mazos"`

---

### Task 5: Controlador anfitrión/invitado y protocolo

**Files:**
- Create:
  - `src/games/airhockey/protocol.ts`
  - `src/games/airhockey/interp.ts`
  - `src/games/airhockey/controller.ts`
- Test:
  - `tests/games/airhockey/interp.test.ts`
  - `tests/games/airhockey/controller.test.ts` (con `createLocalSession` de `src/games/local-session.ts` y temporizadores falsos)

**Interfaces:**
- Consumes: `World`, `step`, `initialWorld` y `clampToHalf` (Task 4), y `MatchSession` y `NetChannel.transport?` (Task 3).
- Produces:
  - **`protocol.ts`:**
    - `type AhMsg =`
      - `{ t: 'in'; x: number; y: number }`: el objetivo del mazo del invitado, en coordenadas del mundo;
      - `{ t: 'snap'; tick: number; puck: Body; mallets: Record<Side, Body>; score: Record<Side, number>; pauseMs: number; over: Side | null }`;
      - `{ t: 'hi' }`: latido o saludo, cada 1000 ms en los dos sentidos.
    - `parseMsg(x: unknown): AhMsg | null`: valida forma y números finitos.
  - **`interp.ts`:**
    - `INTERP_DELAY_MS = 100`.
    - `createSnapBuffer()` con:
      - `push(s: Snap, atMs: number): void`, que descarta un tick ≤ al último;
      - `sample(nowMs: number): Snap | null`, que interpola linealmente disco y mazos entre las dos instantáneas que rodean `nowMs − INTERP_DELAY_MS` y devuelve la última si no hay posterior.
  - **`controller.ts`:**
    - `type View = { world: World; mySide: Side; waiting: boolean; transport: 'p2p' | 'relay' | 'store' }`.
    - `startAirHockey(session: MatchSession, toWorld: (px: Vec) => Vec, onFrame: (v: View) => void, clock?: { now(): number; every(ms: number, fn: () => void): () => void }): { stop(): void }`.
  - **Anfitrión:**
    - Tick a `TICK_HZ` con `step`. Su objetivo es `clampToHalf('host', toWorld(aim))`, donde `aim` es `{x: input.get('aimX'), y: input.get('aimY')}`.
    - El objetivo del invitado es el último `'in'` recibido.
    - Manda `'snap'` cada 3 ticks (unos 20/s) en `'p2p'` y cada 4 en `'relay'` (unos 15/s).
  - **Invitado:**
    - Manda `'in'` unas 30/s en p2p y 15/s en relé, con `clampToHalf('guest', toWorld(aim))`. `toWorld` ya incluye el giro de 180°.
    - Dibuja `sample(now)`, pero con su propio mazo en su objetivo local (predicción).
  - **Silencio:** si en **3000 ms** no llega nada del rival, `waiting = true` y el anfitrión no avanza la simulación. El primer mensaje lo devuelve a `false`.
  - **Fin:** cuando `over`, cada lado llama una sola vez a `session.finish({ winner: over === mySide ? 'me' : 'opponent', score: \`${score.host}-${score.guest}\` })`. El anfitrión manda unas cuantas instantáneas finales antes de parar, para que el invitado vea el `over`.
  - **`stop()`:** cancela todos los temporizadores y oyentes.

- [ ] **Step 1: Tests que fallan**
  - `interp`:
    - entre `tick 1 @0 ms` (x = 0) y `tick 2 @50 ms` (x = 100), `sample(125)` da x = 50;
    - un tick antiguo se descarta;
    - una instantánea sola se devuelve tal cual.
  - `parseMsg` rechaza NaN, `t` desconocido y la falta de campos.
  - Controlador con el par local (`sync: true`) y un reloj falso:
    - el anfitrión manda `'snap'` cada 3 ticks con transporte `'p2p'` y cada 4 con `'relay'`;
    - el objetivo que manda el invitado mueve su mazo en el mundo del anfitrión;
    - el mazo del invitado nunca entra en la mitad del anfitrión, aunque mande y = `TABLE_H`;
    - en el `View` del invitado, su mazo está en el objetivo local aunque no haya llegado instantánea;
    - sin mensajes del rival durante 3000 ms → `waiting` y el `tick` del anfitrión no avanza; con un `'hi'` sigue;
    - forzando un mundo con `score.host = 6` y un gol del anfitrión → los dos lados llaman a `finish` una vez, con `score '7-…'` igual y ganadores complementarios;
    - `stop()` → sin temporizadores pendientes, y un mensaje posterior no hace nada.

- [ ] **Step 2: Comprobar que fallan.** Run: `npx vitest run tests/games/airhockey`. Expected: FAIL.

- [ ] **Step 3: Implementar.** El reloj por defecto usa `performance.now` y `setInterval`. Los tests inyectan el suyo.

- [ ] **Step 4: Verificar.** Run: `npm test && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -m "feat(air hockey): anfitrión autoritativo, entradas del invitado e interpolación"`

---

### Task 6: Dibujo con Phaser, módulo y banco de pruebas

**Files:**
- Create:
  - `src/games/airhockey/render.ts`, la escena Phaser;
  - `src/games/airhockey/index.ts`, el `GameModule`;
  - `src/games/airhockey/airhockey.css`;
  - `src/games/airhockey/dev.ts` y `dev/airhockey.html`, el banco local con dos mesas.
- Modify:
  - `src/games/registry.ts`: añadir `airhockeyModule`;
  - `vite.config.ts`: la entrada dev `airhockey`, igual que `chess`;
  - `package.json`: `phaser@^3.90.0`.
- Test: `tests/games/airhockey/module.test.ts`

**Interfaces:**
- Consumes: `startAirHockey` y `View` (Task 5), y las constantes de `config.ts`.
- Produces:
  - `airhockeyModule: GameModule = { id: 'airhockey', name: 'Air hockey', mode: 'realtime', mount }`.
  - `mount(container, session)`:
    - crea `.ah-root` con un marcador HTML `.ah-score` («{yo} – {rival}», con los nombres), un aviso `.ah-wait` («Esperando al rival…», `role="status"`, oculto si no `waiting`) y un hueco `.ah-stage` para el lienzo;
    - carga `render.ts` con `import()` (este importa `phaser`) y crea un `Phaser.Game` en `.ah-stage` con `scale: FIT` y el tamaño `TABLE_W`×`TABLE_H`;
    - `toWorld` convierte px del contenedor a mundo usando el rectángulo del lienzo y, si soy invitado, gira 180°;
    - `startAirHockey` arranca a la vez que se carga Phaser. Los frames anteriores a que esté listo solo actualizan el marcador;
    - `destroy()` hace `stop()` y `game.destroy(true)`, quita el DOM, y si la carga diferida termina después de `destroy` no crea nada.
  - `render.ts`:
    - exporta `createTableRenderer(Phaser, parent: HTMLElement, mySide: Side): { draw(v: View): void; destroy(): void }`;
    - dibuja con `Graphics`: mesa azul hielo con bandas, línea y círculo central, porterías; disco negro; mazos de colores (el mío ámbar `#facc15`, el rival rojo `#ef4444`);
    - con el giro de 180° para el invitado.

- [ ] **Step 1: Tests que fallan** (con `render.ts` mockeado mediante `vi.mock`)
  - `getGame('airhockey')` devuelve el módulo con `mode 'realtime'`.
  - `mount` pinta `.ah-score` con «0 – 0» y los nombres.
  - Un `View` con `waiting` muestra `.ah-wait`.
  - `toWorld` del invitado gira: la esquina superior izquierda del lienzo es `(TABLE_W, TABLE_H)`.
  - `destroy()` antes de que resuelva la carga diferida → no se llama a `createTableRenderer`.
  - `destroy()` después de la carga → se llama a `destroy` del renderer, y `stop` del controlador también.

- [ ] **Step 2: Comprobar que fallan.** Run: `npx vitest run tests/games/airhockey/module.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implementar.** Instala `phaser@^3.90.0` y comprueba con `npm run build` que Phaser va en un chunk aparte (busca un `dist/assets/*phaser*` o similar, distinto de `index-*.js`).

- [ ] **Step 4: Probar en el banco local.** `npm run dev` y abrir `/dev/airhockey.html`, que pinta dos mesas con `createLocalSession`, el anfitrión movido con el ratón y el invitado con otro ratón o fijo. Captura con Playwright de las dos mesas, comprobando que se ve el disco y los mazos.

- [ ] **Step 5: Verificar.** Run: `npm test && npx tsc --noEmit && npm run build`. Expected: PASS.

- [ ] **Step 6: Commit.** `git commit -m "feat(air hockey): mesa con Phaser, módulo registrado y banco de pruebas"`

---

### Task 7: E2E del air hockey entre dos navegadores

**Files:**
- Create: `e2e/airhockey.e2e.mjs`, con el mismo andamiaje que `e2e/estadio.e2e.mjs` (emuladores, dev sign-in, siembra de la lista blanca y usuarios ficticios `@example.com`).
- Modify: `src/games/airhockey/config.ts`. Solo en modo emuladores se puede leer `localStorage['ah-win-goals']`, para jugar a 1 gol en la e2e. `WIN_GOALS` sigue siendo 7.

**Pasos de la e2e** (dos contextos, A anfitrión y B invitado):
1. A reta a B a Air hockey desde Juegos y B acepta. Los dos ven el VS y luego un `canvas` dentro de `.ah-stage`.
2. Con `ah-win-goals = 1`:
   - A mueve el ratón por su mitad hasta golpear el disco hacia arriba (reintentando trayectorias hasta 20 s);
   - B ve que su `.ah-score` cambia, y A ve «¡HAS GANADO!» y B «HAS PERDIDO»;
   - la partida queda `finished` y no `disputed`.
3. Repetir 1 y 2 con `net-force-relay = 1` en los dos contextos: el gol también llega por el relé.
4. A mitad de una partida, B cierra su pestaña → A ve «Esperando al rival…» en menos de 5 s.

Capturas en `e2e/shots/` (escritorio) de la mesa del anfitrión y del invitado.

- [ ] **Step 1: Escribir el script.**
- [ ] **Step 2: Ejecutar.** Run: `npx firebase emulators:exec --only auth,firestore,database "node e2e/airhockey.e2e.mjs"`. Expected: todos los pasos OK. Si un paso falla, corregir la causa en el código de las tareas 1 a 6, no en el test.
- [ ] **Step 3: Verificación completa.** Run: `npm test && npm run test:rules && npx tsc --noEmit && npm run build`, y la e2e de Estadio sigue en verde: `npx firebase emulators:exec --only auth,firestore,database "node e2e/estadio.e2e.mjs"`.
- [ ] **Step 4: Commit.** `git commit -m "test(e2e): air hockey entre dos navegadores, por WebRTC y por relé"`
