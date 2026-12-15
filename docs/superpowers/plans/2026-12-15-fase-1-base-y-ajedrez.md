# Fase 1 — Base de la web + Ajedrez · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web desplegada en GitHub Pages donde los amigos de la lista blanca entran con Google, crean su avatar, ven quién está conectado, se retan al ajedrez, juegan online y ven su ELO en los rankings.

**Architecture:** SPA en TypeScript + Vite sin framework, enrutado por hash. `src/core/` habla con Firebase (Auth, Firestore, Realtime Database); `src/net/` da los canales de comunicación de partida; `src/ui/` son las pantallas; `src/games/<juego>/` son módulos que solo conocen `MatchSession`. En esta fase el canal de partida va por Firestore (juego por turnos); WebRTC llega en la fase 2.

**Tech Stack:** TypeScript 5.x/7.x (la que instale `npm create vite`), Vite, Vitest (+ jsdom), Firebase JS SDK v13 modular, chess.js 1.x, firebase-tools (emuladores) + @firebase/rules-unit-testing, GitHub Actions → GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-15-minijuegos-design.md`

## Global Constraints

- Plan gratuito Spark: sin Cloud Functions; nada de escrituras de tiempo real a Firestore.
- Solo usuarios cuyo correo esté en `config/allowlist.emails` pueden leer o escribir nada (Firestore y Realtime Database).
- Interfaz en español; identificadores de código en inglés.
- ELO: inicial 1200; `E = 1 / (1 + 10^((Rrival − Rpropio) / 400))`; `Δ = K × (S − E)`; K = 40 en las 10 primeras partidas del jugador en ese juego, luego 32; ganador mínimo +1 y perdedor mínimo −1; empate S = 0,5.
- Global: media de los ELO de los juegos con ≥ 5 partidas; si ninguno, "sin clasificar".
- Reto caduca a los 30 s. Desconexión > 30 s = derrota.
- Avatar inmutable tras crearlo; solo un admin lo reinicia.
- Ajedrez: 5 min + 3 s por jugada; tablas por acuerdo, ahogado, triple repetición, material insuficiente (y regla de 50 movimientos, que chess.js ya detecta); rendirse.
- Los juegos (`src/games/**`) no importan nada de `firebase`, `src/core/` (salvo `contracts.ts` y `types.ts`) ni `src/ui/`; sí pueden importar `src/shared/`.
- Ningún correo personal en el repositorio (es público): la lista blanca y los admins viven solo en Firestore.
- Ruta base de Vite: `/casadelaossa_multiplayer/`.
- Phaser no se usa en esta fase (el ajedrez se pinta con DOM). Se añadirá en la fase 2.

## Review Focus

1. **Correo no autorizado que entra con Google:** debe ver "Tu cuenta no tiene acceso" y cerrarse la sesión; nunca llegar al lobby ni escribir nada. → Test de reglas en la Tarea 4 y test de `checkAccess` en la Tarea 3.
2. **Dos pestañas abiertas del mismo usuario:** la presencia no debe marcarle "desconectado" al cerrar una de ellas mientras la otra sigue abierta. → Test en la Tarea 5 (conexiones por pestaña bajo `status/{uid}/connections`).
3. **Los dos jugadores reportan a la vez:** el ELO debe aplicarse exactamente una vez. → Test de transacción concurrente en la Tarea 6.
4. **Reto aceptado después de caducar o cuando el retado ya está jugando:** no debe crearse partida. → Test en la Tarea 6.
5. **Recargar la página en mitad de una partida de ajedrez:** se vuelve a la partida con el tablero y los relojes correctos. → Test de reconstrucción del estado desde los mensajes en la Tarea 7 y de `resumeActiveMatch` en la Tarea 6.

---

## Estructura de archivos

```
index.html                       raíz de la SPA
vite.config.ts                   base '/casadelaossa_multiplayer/', config de Vitest
firebase.json / .firebaserc      emuladores y despliegue de reglas
firestore.rules                  reglas de Firestore
database.rules.json              reglas de Realtime Database
.github/workflows/deploy.yml     build + despliegue a Pages
src/main.ts                      arranque: auth → router
src/core/contracts.ts            contrato juegos ↔ plataforma (fuente única)
src/core/types.ts                tipos de datos de Firestore (UserDoc, Avatar, ChallengeDoc, MatchDoc…)
src/core/firebase.ts             inicialización y config del proyecto
src/core/elo.ts                  cálculo ELO puro
src/core/auth.ts                 Google + comprobación de lista blanca
src/core/users.ts                perfil, avatar, ratings, rankings
src/core/presence.ts             presencia en Realtime Database
src/core/challenges.ts           retos
src/core/matches.ts              partidas, reportes, aplicación del ELO
src/core/session.ts              construye MatchSession para un juego
src/net/firestore-channel.ts     NetChannel sobre matches/{id}/messages
src/input/keyboard-mouse.ts      InputSource de teclado y ratón
src/games/registry.ts            lista de GameModule disponibles
src/games/chess/                 módulo de ajedrez
src/ui/router.ts, src/ui/app.ts  enrutado por hash y marco común
src/ui/screens/*.ts              pantallas
src/shared/avatar/               modelo y dibujo por capas del avatar (lo usan UI y juegos)
src/ui/styles.css                estilo global
tests/                           tests unitarios (espejo de src/) y tests/rules/ (emulador)
```

## Modelo de datos (lo usan las Tareas 3–9)

```ts
// src/core/types.ts
type Avatar = { skin: 0|1|2|3|4|5; hair: 0|1|2|3|4|5; hairColor: string; shirt: string; shorts: string; number: number /*0–99*/; shoes: 0|1|2|3 };
type Rating = { elo: number; games: number; wins: number; losses: number; draws: number };
type UserDoc = { uid: string; name: string; photoURL: string | null; avatar: Avatar | null;
                 ratings: Partial<Record<GameId, Rating>>; lastMatchId: string | null; createdAt: Timestamp };
type ChallengeDoc = { from: string; to: string; game: GameId; options: Record<string,string>;
                      status: 'pending'|'accepted'|'declined'|'expired'|'cancelled'; matchId: string | null; createdAt: Timestamp; expiresAt: Timestamp };
type Report = { winner: string | 'draw'; reason: 'normal'|'abandon'|'timeout'|'resign'; score?: string };
type MatchDoc = { game: GameId; players: [hostUid: string, guestUid: string]; options: Record<string,string>;
                  status: 'active'|'finished'|'disputed'|'applied'|'annulled'; reports: Record<string, Report>;
                  eloDelta: Record<string, number> | null; createdAt: Timestamp; finishedAt: Timestamp | null };
```

- `config/allowlist`: `{ emails: string[]; admins: string[] }` (correos en minúsculas). Lo crea el usuario a mano en la consola.
- `users/{uid}`, `challenges/{id}`, `matches/{id}`, `matches/{id}/messages/{seq}` (`{ seq: number; from: string; data: unknown; at: Timestamp }`, `seq` = id del documento con relleno de ceros a 6 dígitos).
- Realtime Database: `status/{uid} = { state: 'online'|'playing'|'offline'; lastChanged: number; connections: { [connId]: true } }`.

---

### Tarea 1: Proyecto, herramientas y despliegue

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts` (entradas `index.html` y `dev/chess.html`), `index.html`, `src/main.ts`, `src/ui/styles.css`, `.github/workflows/deploy.yml`, `.gitignore`, `firebase.json`, `.firebaserc`, `tests/smoke.test.ts`

**Interfaces:**
- Produces: scripts npm `dev`, `build`, `test` (Vitest unitario), `test:rules` (`firebase emulators:exec --only firestore,database "vitest run tests/rules"`).

- [ ] **Step 1:** Crear el proyecto con `npm create vite@latest . -- --template vanilla-ts` e instalar `firebase chess.js` y, de desarrollo, `vitest jsdom firebase-tools @firebase/rules-unit-testing`.
- [ ] **Step 2:** `vite.config.ts` con `base: '/casadelaossa_multiplayer/'` y `test: { environment: 'jsdom', exclude: ['tests/rules/**', 'node_modules/**'] }`.
- [ ] **Step 3:** Test `tests/smoke.test.ts`: `expect(1 + 1).toBe(2)`; `npm test` → PASS. `npm run build` → genera `dist/` sin errores.
- [ ] **Step 4:** `.github/workflows/deploy.yml`: en push a `main`, `npm ci && npm test && npm run build`, luego `actions/upload-pages-artifact` con `dist` y `actions/deploy-pages`.
- [ ] **Step 5:** `firebase.json` con `firestore.rules`, `database.rules.json` y emuladores `auth` 9099, `firestore` 8080, `database` 9000; `.firebaserc` con `default: casadelaossa-multiplayer`.
- [ ] **Step 6:** Commit `chore: proyecto Vite + TypeScript, tests y despliegue a Pages`.

### Tarea 2: Contrato, entrada y ELO

**Files:**
- Create: `src/core/contracts.ts`, `src/core/types.ts`, `src/core/elo.ts`, `src/input/keyboard-mouse.ts`
- Test: `tests/core/elo.test.ts`, `tests/input/keyboard-mouse.test.ts`

**Interfaces:**
- Produces (contracts.ts, tal cual el diseño 5.1, más):
  - `type InputAction = 'moveX'|'moveY'|'aimX'|'aimY'|'action1'|'action2'|'dribble'|'steal'`
  - `interface InputSource { get(a: InputAction): number /* -1..1 o 0/1; aimX/aimY en px del contenedor */; destroy(): void }`
  - `interface NetChannel { send(data: unknown): void; onMessage(cb: (data: unknown, from: 'me'|'opponent') => void): () => void; history(): Promise<unknown[]>; close(): void }`
  - `type PlayerInfo = { uid: string; name: string; avatar: Avatar | null; elo: number }`
  - `type GameOption = { key: string; label: string; choices: { value: string; label: string }[] }`
- Produces (elo.ts):
  - `expectedScore(own: number, rival: number): number`
  - `kFactor(gamesPlayed: number): 40 | 32`
  - `eloDelta(own: Rating, rival: Rating, score: 0 | 0.5 | 1): number` (redondeado a entero; aplica mínimo ±1 en victoria/derrota)
  - `applyResult(a: Rating, b: Rating, scoreA: 0|0.5|1): [Rating, Rating]`
  - `globalRating(ratings: Partial<Record<GameId, Rating>>): number | null`
  - `DEFAULT_RATING: Rating = { elo: 1200, games: 0, wins: 0, losses: 0, draws: 0 }`
- Produces (keyboard-mouse.ts): `createKeyboardMouseInput(container: HTMLElement): InputSource` (WASD/flechas → moveX/moveY; ratón → aimX/aimY; clic izq/Espacio → action1; clic der/E → action2; Shift → dribble; Q → steal).

- [ ] **Step 1: Tests ELO que fallan**
```ts
expect(expectedScore(1200, 1200)).toBeCloseTo(0.5)
expect(kFactor(9)).toBe(40); expect(kFactor(10)).toBe(32)
const strong = { ...DEFAULT_RATING, elo: 1700, games: 20 }, weak = { ...DEFAULT_RATING, elo: 800, games: 20 }
expect(eloDelta(strong, weak, 1)).toBe(1)      // mínimo +1
expect(eloDelta(weak, strong, 0)).toBe(-1)     // mínimo −1
expect(eloDelta(weak, strong, 1)).toBe(32)     // 31,8 redondeado
expect(eloDelta(strong, weak, 0)).toBe(-32)
expect(eloDelta({ ...DEFAULT_RATING }, { ...DEFAULT_RATING }, 1)).toBe(20)  // K=40
expect(eloDelta({ ...DEFAULT_RATING }, { ...DEFAULT_RATING }, 0.5)).toBe(0)
const [a, b] = applyResult(DEFAULT_RATING, DEFAULT_RATING, 0.5)
expect(a).toEqual({ elo: 1200, games: 1, wins: 0, losses: 0, draws: 1 })
expect(globalRating({ chess: { ...DEFAULT_RATING, elo: 1300, games: 5 }, futsal: { ...DEFAULT_RATING, elo: 1500, games: 4 } })).toBe(1300)
expect(globalRating({ chess: { ...DEFAULT_RATING, games: 4 } })).toBeNull()
```
- [ ] **Step 2:** `npx vitest run tests/core/elo.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar `elo.ts`, `contracts.ts`, `types.ts`. En `applyResult` cada jugador usa su propio `kFactor`, por lo que los deltas pueden no ser simétricos (es correcto).
- [ ] **Step 4:** Test de entrada: con jsdom, disparar `keydown` de `KeyD` → `get('moveX') === 1`; `keyup` → `0`; `mousemove` a (50, 20) sobre el contenedor → `aimX === 50`, `aimY === 20`; tras `destroy()` los eventos ya no cambian el estado. Implementar y pasar.
- [ ] **Step 5:** `npm test` → PASS. Commit `feat: contrato de juegos, capa de entrada y cálculo ELO`.

### Tarea 3: Firebase, inicio de sesión y lista blanca

**Files:**
- Create: `src/core/firebase.ts`, `src/core/auth.ts`
- Test: `tests/core/auth.test.ts`

**Interfaces:**
- Produces:
  - `firebase.ts`: `app`, `auth`, `db` (Firestore), `rtdb` (Database). Si `import.meta.env.VITE_USE_EMULATORS === 'true'`, conecta a los emuladores de la Tarea 1.
  - `auth.ts`: `signInWithGoogle(): Promise<void>`; `signOutUser(): Promise<void>`; `checkAccess(email: string | null, allowlist: { emails: string[]; admins: string[] } | null): 'allowed' | 'admin' | 'denied'`; `watchSession(cb: (s: { status: 'signed-out' } | { status: 'denied'; email: string } | { status: 'ready'; uid: string; isAdmin: boolean }) => void): () => void`.

Config del proyecto (pública por diseño):
```ts
{ apiKey: "AIzaSyDFQvMsKU54sCUBaDtD48-7IIjs93W1wbU", authDomain: "casadelaossa-multiplayer.firebaseapp.com",
  databaseURL: "https://casadelaossa-multiplayer-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "casadelaossa-multiplayer", storageBucket: "casadelaossa-multiplayer.firebasestorage.app",
  messagingSenderId: "340934533104", appId: "1:340934533104:web:7284979f14031b73544735" }
```

- [ ] **Step 1:** Tests de `checkAccess`: correo en `emails` → `'allowed'`; en `admins` → `'admin'`; comparación sin distinguir mayúsculas (`'Ana@Gmail.com'` vs `'ana@gmail.com'` → `'allowed'`); `null` email o `null` allowlist → `'denied'`.
- [ ] **Step 2:** Ejecutar → FAIL. Implementar. Ejecutar → PASS.
- [ ] **Step 3:** `watchSession`: con usuario autenticado lee `config/allowlist`; si la lectura falla por permisos o da `'denied'`, cierra sesión y emite `denied` con el correo. Sin test unitario (se cubre con las reglas y la prueba manual de la Tarea 10).
- [ ] **Step 4:** Commit `feat: inicio de sesión con Google y lista blanca`.

### Tarea 4: Reglas de seguridad

**Files:**
- Create: `firestore.rules`, `database.rules.json`
- Test: `tests/rules/firestore.test.ts`, `tests/rules/database.test.ts`

**Interfaces:**
- Consumes: modelo de datos de arriba.

Reglas que hay que expresar:
- Función `allowed()` = autenticado y `request.auth.token.email.lower()` en `get(/config/allowlist).data.emails`; `isAdmin()` igual con `admins`.
- `config/allowlist`: leer `allowed()`; escribir solo `isAdmin()`.
- `users/{uid}`: leer `allowed()`. Crear solo el propio, con `ratings == {}`, `avatar == null`, `lastMatchId == null`. Actualizar el propio: `name`/`photoURL` libres; `avatar` solo de `null` a valor válido; nunca `ratings`. Admin: puede poner `avatar` a `null`. Actualizar `ratings` + `lastMatchId` (propio o del rival) solo si `getAfter(/matches/{lastMatchId}).status == 'applied'`, `get(/matches/{lastMatchId}).status == 'finished'`, y ambos uids están en `players`.
- `challenges/{id}`: crear `from == auth.uid`, `status == 'pending'`; actualizar: el `to` pasa `pending → accepted|declined`, el `from` pasa `pending → cancelled`; cualquiera de los dos `pending → expired` si `request.time > expiresAt`.
- `matches/{id}`: crear solo el retado al aceptar (en la misma escritura por lotes que el reto: `getAfter(challenge).status == 'accepted'`); cada jugador escribe solo `reports.{su uid}`; `status` cambia `active → finished|disputed` al haber dos reportes; `finished → applied` en la transacción de ELO; admin puede pasar `disputed → applied|annulled`.
- `matches/{id}/messages/{seq}`: leer y crear solo jugadores con `from == auth.uid` y partida `active`; nunca actualizar ni borrar.
- Realtime Database: `status/$uid` lectura para cualquier autenticado, escritura solo `auth.uid == $uid`. (RTDB no puede leer la lista blanca de Firestore; aceptable porque solo expone presencia.)

- [ ] **Step 1:** Tests con `@firebase/rules-unit-testing` (sembrar `config/allowlist` con `withSecurityRulesDisabled`): `assertFails` para usuario fuera de la lista leyendo `users`; `assertSucceeds` creando su propio `users/{uid}` dentro de la lista; `assertFails` al cambiar un `avatar` ya puesto; `assertSucceeds` admin poniendo `avatar: null`; `assertFails` subiéndose el ELO sin partida; `assertFails` escribiendo `reports` del rival; `assertFails` aceptando un reto ajeno; `assertFails` escribiendo `status/otroUid` en RTDB.
- [ ] **Step 2:** `npm run test:rules` → FAIL (sin reglas). Escribir reglas. → PASS.
- [ ] **Step 3:** Commit `feat: reglas de seguridad de Firestore y Realtime Database`.

### Tarea 5: Usuarios, avatar y presencia

**Files:**
- Create: `src/core/users.ts`, `src/core/presence.ts`
- Test: `tests/rules/users-presence.test.ts` (contra emuladores)

**Interfaces:**
- Produces (users.ts): `ensureUserDoc(user: { uid; displayName; photoURL }): Promise<UserDoc>`; `saveAvatar(uid: string, avatar: Avatar): Promise<void>` (lanza `Error('avatar-locked')` si ya existe); `watchUsers(cb: (users: UserDoc[]) => void): () => void`; `ratingOf(u: UserDoc, g: GameId): Rating` (devuelve `DEFAULT_RATING` si falta); `rankings(users: UserDoc[], g: GameId | 'global'): { user: UserDoc; value: number | null; rating?: Rating }[]` (orden descendente; `null` al final).
- Produces (presence.ts): `startPresence(uid: string): () => void`; `setPlaying(uid: string, playing: boolean): Promise<void>`; `watchPresence(cb: (m: Record<string, 'online'|'playing'|'offline'>) => void): () => void`.

- [ ] **Step 1:** Tests: `ensureUserDoc` dos veces no duplica ni resetea; `saveAvatar` dos veces → la segunda lanza `avatar-locked`; `rankings(..., 'global')` pone "sin clasificar" al final. Presencia: dos `startPresence` del mismo uid (dos pestañas), cerrar uno → `watchPresence` sigue dando `'online'`; cerrar ambos → `'offline'`.
- [ ] **Step 2:** FAIL → implementar (presencia: cada pestaña añade `status/{uid}/connections/{pushId}` con `onDisconnect().remove()`; el estado es `offline` si no hay conexiones, si no `state`) → PASS.
- [ ] **Step 3:** Commit `feat: perfiles, avatar bloqueado y presencia`.

### Tarea 6: Retos, partidas y aplicación del ELO

**Files:**
- Create: `src/core/challenges.ts`, `src/core/matches.ts`
- Test: `tests/rules/challenges-matches.test.ts` (emuladores), `tests/core/matches.test.ts` (lógica pura)

**Interfaces:**
- Produces (challenges.ts): `sendChallenge(to: string, game: GameId, options: Record<string,string>): Promise<string>`; `watchIncoming(uid, cb: (c: (ChallengeDoc & { id: string })[]) => void): () => void`; `watchOutgoing(uid, cb)`; `acceptChallenge(id: string): Promise<string /* matchId */>` (lanza `Error('challenge-expired')` o `Error('opponent-busy')`); `declineChallenge(id)`, `cancelChallenge(id)`.
- Produces (matches.ts): `reportResult(matchId: string, report: Report): Promise<'waiting'|'applied'|'disputed'>`; `watchMatch(id, cb: (m: MatchDoc) => void)`; `resumeActiveMatch(uid): Promise<string | null>`; `claimAbandon(matchId): Promise<void>`; `concedePendingAbandons(uid): Promise<void>`; puro: `reportsAgree(a: Report, b: Report): boolean`; `scoreFor(uid: string, r: Report): 0 | 0.5 | 1`.

Reglas de negocio:
- `acceptChallenge`: en una transacción, si `now > expiresAt` → marca `expired` y lanza `challenge-expired`; si cualquiera de los dos tiene una partida `active` → lanza `opponent-busy`; si no, crea `matches/{nuevo}` con `players: [from, to]` (el retador es anfitrión) y marca el reto `accepted` con `matchId`.
- `reportResult`: escribe `reports.{uid}`; si ya está el del rival, en una transacción: si coinciden → calcula `applyResult`, actualiza ambos `users` (ratings + `lastMatchId`), `eloDelta` y `status: 'applied'`; si no → `disputed`. La transacción relee el estado: si ya es `applied`, no hace nada.
- Abandono: si el rival lleva > 30 s `offline` con la partida `active`, el que queda llama a `claimAbandon` (escribe su reporte con `reason: 'abandon'` y él como ganador). Al volver a entrar, `concedePendingAbandons` busca partidas `active` propias con un reporte de abandono del rival y escribe el reporte coincidente (derrota). Si no vuelve nunca, el admin la resuelve.

- [ ] **Step 1:** Tests puros: `reportsAgree` true si mismo `winner` (aunque `reason` difiera en `timeout`/`resign`), false si no; `scoreFor`.
- [ ] **Step 2:** Tests con emulador: aceptar reto caducado → `challenge-expired` y no hay partida; aceptar estando el retador en partida activa → `opponent-busy`; dos `reportResult` coincidentes **lanzados a la vez** con `Promise.all` → ELO aplicado una sola vez (1200 → 1220 / 1180 con K=40) y `status: 'applied'`; reportes contradictorios → `disputed` y ratings sin cambios; `resumeActiveMatch` devuelve la partida activa; `concedePendingAbandons` cierra una partida con abandono pendiente.
- [ ] **Step 3:** FAIL → implementar → PASS.
- [ ] **Step 4:** Commit `feat: retos, partidas y aplicación del ELO`.

### Tarea 7: Canal de partida por turnos y MatchSession

**Files:**
- Create: `src/net/firestore-channel.ts`, `src/core/session.ts`
- Test: `tests/rules/channel.test.ts` (emuladores)

**Interfaces:**
- Consumes: `NetChannel`, `MatchSession`, `PlayerInfo` (Tarea 2); `reportResult`, `setPlaying` (Tareas 5–6).
- Produces: `createFirestoreChannel(matchId: string, myUid: string): NetChannel` (envía documentos `messages/{seq}` con `seq` creciente y entrega en orden de `seq`, ignorando duplicados; `history()` devuelve todos los `data` en orden); `createMatchSession(matchId: string, me: UserDoc, opponent: UserDoc, match: MatchDoc, onFinished: (r: MatchResult) => void): MatchSession` (`finish` traduce `MatchResult` a `Report` con uids, llama a `reportResult` y luego a `onFinished`).

- [ ] **Step 1:** Tests: A envía 3 mensajes, B los recibe en orden con `from: 'opponent'`; A también recibe los suyos con `from: 'me'`; un canal nuevo (recarga) obtiene los 3 en `history()`; `close()` deja de entregar.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Commit `feat: canal de partida por Firestore y MatchSession`.

### Tarea 8: Ajedrez

**Files:**
- Create: `src/games/chess/index.ts`, `src/games/chess/logic.ts`, `src/games/chess/board.ts`, `src/games/chess/clock.ts`, `src/games/chess/config.ts`, `src/games/chess/chess.css`, `src/games/registry.ts`, `src/games/local-session.ts`
- Test: `tests/games/chess/logic.test.ts`, `tests/games/chess/clock.test.ts`

**Interfaces:**
- Consumes: solo `src/core/contracts.ts`.
- Produces: `chessModule: GameModule` (`id: 'chess'`, `name: 'Ajedrez'`, `mode: 'turns'`); `registry.ts`: `games: GameModule[]` y `getGame(id: GameId): GameModule | undefined`; `createLocalSession(game: GameModule): MatchSession` (dos jugadores en el mismo navegador, `net` en memoria) para probar sin red.
- Mensajes por `net`: `{ t: 'move', san: string, at: number }`, `{ t: 'resign' }`, `{ t: 'offer-draw' }`, `{ t: 'accept-draw' }`, `{ t: 'decline-draw' }`, `{ t: 'flag' }`.
- `config.ts`: `INITIAL_MS = 300_000`, `INCREMENT_MS = 3_000`.

Comportamiento:
- El anfitrión juega con blancas. Tablero girado para negras. Mover con clic-clic o arrastrar; resaltar movimientos legales y la última jugada; promoción con selector.
- `logic.ts` reconstruye el estado completo aplicando el `history()` (recarga a mitad de partida).
- Reloj: cada `move` lleva `at` (hora del cliente que mueve); el tiempo gastado de cada jugada = `at` − `at` de la jugada anterior, y se suma el incremento. Cuando a un jugador se le acaba el tiempo en su pantalla, envía `flag`; ambos terminan con derrota por tiempo de quien se quedó sin tiempo, salvo que el rival no tenga material para dar mate (tablas).
- Fin: jaque mate, ahogado, triple repetición, material insuficiente, 50 movimientos, tablas acordadas, rendición o tiempo → `session.finish(...)` en ambos clientes con el mismo resultado.

- [ ] **Step 1: Tests de lógica**
```ts
const s = replay(['f3','e5','g4','Qh4'])           // mate del loco
expect(s.outcome).toEqual({ winner: 'black', reason: 'checkmate' })
expect(replay(['e4']).turn).toBe('black')
expect(() => replay(['e5'])).toThrow()            // jugada ilegal de blancas
expect(drawAgreed([{ t: 'offer-draw' }, { t: 'accept-draw' }])).toBe(true)
expect(drawAgreed([{ t: 'accept-draw' }])).toBe(false)   // sin oferta previa no hay tablas
```
Más un caso de ahogado desde FEN (`'7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'` → `{ winner: 'draw', reason: 'stalemate' }`).
- [ ] **Step 2: Tests de reloj:** `clockAfter(startAt: number, moveTimes: number[], initialMs: number, incrementMs: number): { white: number; black: number }`.
```ts
expect(clockAfter(0, [10_000, 25_000], 300_000, 3_000)).toEqual({ white: 293_000, black: 288_000 })
expect(clockAfter(0, [], 300_000, 3_000)).toEqual({ white: 300_000, black: 300_000 })
```
- [ ] **Step 3:** FAIL → implementar `logic.ts` y `clock.ts` → PASS.
- [ ] **Step 4:** Implementar `board.ts` e `index.ts` (DOM, sin dependencias de UI). Añadir una página de desarrollo `dev/chess.html` (entrada extra de Vite, no enlazada desde la web) que monta el juego con `createLocalSession`, y probar a mano una partida con mate y otra con rendición.
- [ ] **Step 5:** Commit `feat: ajedrez online`.

### Tarea 9: Interfaz — marco, inicio de sesión y avatar

**Files:**
- Create: `src/ui/router.ts`, `src/ui/app.ts`, `src/ui/screens/login.ts`, `src/ui/screens/denied.ts`, `src/shared/avatar/model.ts`, `src/shared/avatar/draw.ts`, `src/ui/screens/avatar-editor.ts`
- Modify: `src/main.ts`, `src/ui/styles.css`
- Test: `tests/ui/router.test.ts`, `tests/ui/avatar-model.test.ts`

**Interfaces:**
- Consumes: `watchSession`, `ensureUserDoc`, `saveAvatar`, `startPresence`.
- Produces: `navigate(route: string): void`, `onRoute(cb)`; rutas `#/login`, `#/avatar`, `#/lobby`, `#/match/:id`, `#/result/:id`, `#/rankings/:game?`, `#/profile/:uid`, `#/admin`. En `src/shared/avatar/` (importable por los juegos de la fase 3): `drawAvatar(ctx: CanvasRenderingContext2D, avatar: Avatar, x: number, y: number, size: number): void`, `AVATAR_OPTIONS` (6 tonos de piel, 6 peinados, 8 colores de pelo, 12 de camiseta, 12 de pantalón, 4 zapatillas) e `isValidAvatar(a: unknown): a is Avatar`.

- [ ] **Step 1:** Tests: `parseRoute('#/match/abc')` → `{ name: 'match', params: { id: 'abc' } }`; ruta desconocida → `lobby`; `isValidAvatar` rechaza `number: 100`, `skin: 6`, colores fuera de `AVATAR_OPTIONS`.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Flujo en `main.ts`: `signed-out` → login; `denied` → pantalla "Tu cuenta (correo) no tiene acceso. Pide al administrador que te añada." con botón "Usar otra cuenta"; `ready` sin avatar → editor (vista previa en vivo, aviso "Tu avatar no se podrá cambiar después", confirmar); `ready` con avatar → `resumeActiveMatch` → partida o lobby; arrancar presencia y `concedePendingAbandons`.
- [ ] **Step 4:** Commit `feat: marco de la interfaz, inicio de sesión y editor de avatar`.

### Tarea 10: Interfaz — lobby, partida, resultado, rankings, perfil y administración

**Files:**
- Create: `src/ui/screens/lobby.ts`, `match.ts`, `result.ts`, `rankings.ts`, `profile.ts`, `admin.ts`, `src/ui/components/challenge-toast.ts`
- Test: `tests/ui/lobby.test.ts`

**Interfaces:**
- Consumes: todo `src/core/`, `games` de `registry.ts`.

Comportamiento:
- **Lobby:** cuadrícula con los 7 juegos (solo Ajedrez activo, el resto "Próximamente"); panel de amigos ordenado conectado-libre → jugando → desconectado, con ELO global y botón "Retar" (solo si está libre); al retar, elegir juego (+ opciones) y ver "Esperando respuesta… (30 s)". Retos entrantes como aviso con Aceptar/Rechazar y cuenta atrás.
- **Partida:** monta el juego con `createMatchSession`, cabecera con avatares, nombres y ELO; botón "Abandonar" con confirmación (cuenta como derrota). Vigila la presencia del rival: tras 30 s `offline`, `claimAbandon`.
- **Resultado:** ganador, `eloDelta` de ambos (o "Esperando al rival…" / "Resultado en disputa, lo revisará el administrador"), botones "Revancha" (envía reto mismo juego y opciones) y "Volver".
- **Rankings:** pestañas Global + uno por juego con posición, nombre, ELO, partidas, V/E/D.
- **Perfil:** ELO por juego, últimas 20 partidas, cara a cara contra cada amigo (V/E/D).
- **Admin:** editar `emails` y `admins` de la lista blanca; reiniciar avatar de un usuario; partidas `disputed` con botones "Dar victoria a X", "Tablas", "Anular".

- [ ] **Step 1:** Test de la función pura `sortFriends(users, presence, myUid)`: excluye al propio usuario y ordena online → playing → offline y luego por nombre.
- [ ] **Step 2:** FAIL → implementar → PASS. Implementar pantallas.
- [ ] **Step 3:** Prueba completa con emuladores (`VITE_USE_EMULATORS=true npm run dev`, dos navegadores con dos usuarios de prueba del emulador de Auth): crear avatar, ver al otro conectado, retar, aceptar, jugar un mate rápido, ver +20/−20 en el resultado y en rankings, recargar a mitad de partida y continuar, cerrar una pestaña 30 s → victoria por abandono al otro.
- [ ] **Step 4:** `npm test && npm run test:rules && npm run build` → todo PASS. Commit `feat: lobby, partidas, rankings, perfil y administración`.

### Tarea 11: Puesta en marcha (pasos manuales del usuario + despliegue)

- [ ] **Step 1 (usuario, consola de Firebase):** Authentication → Google activado; Authentication → Configuración → Dominios autorizados: añadir `idelaossa.github.io`; Firestore → crear documento `config/allowlist` con `emails` (los 10 correos en minúsculas) y `admins` (su correo).
- [ ] **Step 2 (usuario, GitHub):** Settings → Pages → Source: "GitHub Actions".
- [ ] **Step 3:** Desplegar reglas: `npx firebase deploy --only firestore:rules,database` (requiere `firebase login` del usuario, o con la herramienta de Firebase de la sesión si está conectada).
- [ ] **Step 4:** Push a `main` vía PR fusionada → la acción despliega. Verificar `https://idelaossa.github.io/casadelaossa_multiplayer/` carga, el inicio de sesión funciona con un correo de la lista y se rechaza con uno de fuera.
