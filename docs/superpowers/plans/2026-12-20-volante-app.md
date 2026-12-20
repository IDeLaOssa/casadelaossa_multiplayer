# Fase 5: volante, coches por circuito, app, cara a cara y emojis — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cinco mejoras sobre la web: volante en las carreras (en pantalla, inclinando el móvil o con flechas), coche según el circuito, instalar como app, cara a cara al retar y en el VS, y emojis durante la partida.

**Architecture:**
- La dirección sale de un módulo puro (`steering.ts`) que el pad táctil usa para dar un `moveX` analógico. La física (`steer` ya es −1..1) y la red no cambian.
- El coche se dibuja una vez en un canvas 2D (`car-art.ts`), que sirve de textura en Phaser y de icono en las tarjetas de circuito.
- Los emojis son una capa de `createMatchSession` sobre el canal en tiempo real, invisible para los juegos.
- La app instalable es solo manifiesto, iconos y metas, sin service worker.

**Tech Stack:** Vite 8, TypeScript, Vitest (jsdom), Phaser 3.90 (solo dibujo), Firebase (RTDB/Firestore, plan Spark), Playwright para las e2e.

**Spec:** `docs/superpowers/specs/2026-12-20-volante-app-design.md`

## Global Constraints

- No se tocan `firestore.rules` ni los protocolos de los juegos. Los emojis no se escriben en Firestore y el ajedrez (canal Firestore) no lleva emojis.
- Modos de dirección: `'wheel' | 'tilt' | 'arrows'`, guardados en `localStorage['rc-steer']`. Por defecto `'wheel'`.
- **Volante en pantalla:** ángulo de −90° a +90° → `steer` lineal de −1 a +1. Al soltar vuelve al centro en unos 150 ms; sin animación con `prefersReducedMotion()` (`src/ui/motion.ts`).
- **Inclinación:**
  - ángulo = `atan2(gx, gy)` sobre la gravedad en el plano de la pantalla (`devicemotion.accelerationIncludingGravity`), con `deviceorientation` como alternativa;
  - zona muerta ±4°, máximo a 35°, paso bajo de unos 80 ms;
  - en iOS se llama a `requestPermission()` desde un toque. Si se deniega o no hay sensor, se pasa a `'wheel'` con un aviso de una línea.
- «Frenar» y «Derrapar» no cambian. El acelerador automático táctil (`pad.active()`) sigue igual. El teclado no cambia.
- **Coches:** `car: 'f1' | 'rally' | 'rally-snow'` en `TrackDef`. Indianápolis y Mónaco usan `'f1'`, Amorebieta `'rally'` y Rovaniemi `'rally-snow'`.
  - Solo cambia el dibujo; la caja de colisión sigue siendo `CAR_L = 36`, `CAR_W = 20`.
  - Colores por jugador: `CAR_COLORS = { mine: 0xfacc15, rival: 0xef4444 }`.
- **App:**
  - `manifest.webmanifest`: nombre «Casa de la Ossa», `short_name` «La Ossa», `display` `standalone`, `start_url` y `scope` `/casadelaossa_multiplayer/`, iconos de 192 y 512.
  - `apple-touch-icon` de 180, `theme-color` y metas `apple-mobile-web-app-*`.
  - Sin service worker y sin la foto del grupo en los iconos.
  - Aviso: «Instálala: Compartir → Añadir a pantalla de inicio». Solo en iPhone o iPad con Safari, si no está instalada y no se ha cerrado antes (`localStorage['install-hint-dismissed']`).
- **Cara a cara:**
  - Formato «Historial en <Juego>: 7–3», con « (1 empate)» o « (N empates)» si hay empates.
  - Sin partidas previas: «Primera vez en <Juego>».
  - Sin datos (cargando o error): no se muestra nada.
- **Emojis:**
  - Reacciones `['😂', '😱', '🔥', '👏', '😤', '🫡']`, mensaje `{ t: 'emo', e: 0..5 }`.
  - Visibles 1,5 s. Como mucho 1 cada 2000 ms por jugador; lo que exceda se descarta al enviar y al recibir.
  - Silenciar se guarda en `localStorage['emoji-muted'] = '1'`.
- Textos en español. Tests con nombres y correos ficticios (Ana, Bea; @example.com).
- Commits en español con las líneas `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` y `Claude-Session: https://claude.ai/code/session_01N6BV7smTjpcqND58MY5Q9Q`.
- Las e2e existentes siguen en verde, con la inestabilidad conocida del fútbol a ~14 fps en la nube.

## Review Focus

1. Dos dedos en el volante o soltar fuera del pad: al soltar el puntero que lo agarró (`pointerup`/`pointercancel`/`lostpointercapture`) vuelve al centro y `moveX` = 0. Un segundo dedo no lo toma. → test en Task 2.
2. La pestaña pierde el foco o se cancela el permiso a mitad de carrera en modo inclinar: `moveX` vuelve a 0 (sin giro fantasma) con `visibilitychange` oculto o sin eventos de sensor durante 500 ms. → test en Task 2.
3. Un mensaje de emoji mal formado (`e` fuera de rango, no entero, `t` raro) o una ráfaga del rival: no llega al juego, no rompe nada y se muestra como mucho uno cada 2 s. → test en Task 5.
4. Mensajes del juego que casualmente tengan `t: 'emo'`: ningún protocolo usa ese `t`. Se comprueba con grep en los protocolos y queda fijado en un test que recorre los tipos de mensaje conocidos. → test en Task 5.
5. Cara a cara con partidas abandonadas o sin resultado (`outcomeFor` null) y de otros juegos: no cuentan. El cálculo es solo de ese juego y ese rival. → test en Task 4.

---

### Task 1: Dirección pura y modo guardado

**Files:**
- Create: `src/games/racing/steering.ts`
- Test: `tests/games/racing/steering.test.ts`

**Interfaces:**
- Produces:
  - `export type SteerMode = 'wheel' | 'tilt' | 'arrows'`
  - `export function loadSteerMode(): SteerMode`: lee `localStorage['rc-steer']`; con un valor desconocido devuelve `'wheel'`.
  - `export function saveSteerMode(m: SteerMode): void`
  - `export function wheelSteer(angleDeg: number): number`: limita a ±90 y divide entre 90.
  - `export function tiltAngle(gx: number, gy: number): number`: grados, `atan2(gx, gy)` normalizado a −180..180. Con el móvil vertical en reposo (gx=0, gy=9.8) da 0.
  - `export function tiltSteer(angleDeg: number): number`: zona muerta 4°, saturación a 35°, lineal entre medias y con signo.
  - `export function createLowPass(tauMs: number): (v: number, dtMs: number) => number`: filtro exponencial `y += (v−y)·(1−e^(−dt/τ))`.
  - `export function wheelAngleFromPointer(cx: number, cy: number, px: number, py: number, startAngle: number, startPointerAngle: number): number`: el ángulo del volante es el inicial más el giro del dedo alrededor del centro, sin saltos al cruzar ±180°.

- [ ] **Step 1: Write the failing tests**
  - `wheelSteer(45)` → `0.5`; `wheelSteer(-200)` → `-1`; `wheelSteer(0)` → `0`.
  - `tiltAngle(0, 9.8)` → `0`; `tiltAngle(9.8, 0)` → `90` (±0.01).
  - `tiltSteer(3)` → `0`; `tiltSteer(-3)` → `0`; `tiltSteer(35)` → `1`; `tiltSteer(-50)` → `-1`; `tiltSteer(19.5)` → `0.5` (±0.01).
  - `createLowPass(80)`: un escalón 0→1 da 1−e^(−16/80) tras 16 ms (±1e-6) y llega a más de 0.99 tras 30 pasos de 16 ms.
  - `wheelAngleFromPointer`: un dedo que da un cuarto de vuelta en sentido horario desde arriba suma +90. Cruzar de 170° a −170° suma +20, no −340.
  - `loadSteerMode()` sin valor da `'wheel'`; tras `saveSteerMode('tilt')` da `'tilt'`; con `'xyz'` guardado da `'wheel'`.
- [ ] **Step 2:** `npx vitest run tests/games/racing/steering.test.ts`. Debe fallar porque el módulo no existe.
- [ ] **Step 3:** Implementar las funciones de arriba en `src/games/racing/steering.ts`.
- [ ] **Step 4:** `npx vitest run tests/games/racing/steering.test.ts`. Debe pasar.
- [ ] **Step 5:** Commit `feat(carreras): cálculo del volante y de la inclinación`.

### Task 2: Pad con volante, inclinación y selector de modo

**Files:**
- Modify: `src/games/racing/touch.ts`, `src/games/racing/racing.css`, `src/games/racing/index.ts` (solo si hace falta pasar el modo o el aviso), `src/games/racing/dev.ts` (que el banco de pruebas también tenga el selector).
- Test: `tests/games/racing/touch.test.ts`

**Interfaces:**
- Consumes: todo lo de Task 1.
- Produces: `createRacePad(opts?: { mode?: SteerMode; sensors?: SensorSource })`, que devuelve un `RacePad` con lo de ahora más:
  - `mode(): SteerMode`
  - `setMode(m: SteerMode): Promise<SteerMode>`: devuelve el modo que queda en efecto; si se deniega la inclinación, `'wheel'`.
  - `SensorSource = { request(): Promise<boolean>; subscribe(cb: (gx: number, gy: number) => void): () => void }`
  - Por defecto, `SensorSource` usa `DeviceMotionEvent` (con `requestPermission` si existe) y `deviceorientation` como alternativa. Los tests inyectan uno falso.
- `get('moveX')`:
  - en `'arrows'`, como ahora;
  - en `'wheel'`, `wheelSteer(ángulo)`;
  - en `'tilt'`, `tiltSteer` del ángulo filtrado, con paso bajo de 80 ms.

- [ ] **Step 1: Write the failing tests** (jsdom con `PointerEvent` sintético, como los tests actuales del pad)
  - Modo `'wheel'`: `pointerdown` arriba del volante y un movimiento de un cuarto de vuelta en sentido horario dan `moveX` ≈ 1. Con `pointerup` vuelve a 0 (inmediato con `prefersReducedMotion`, tras unos 150 ms sin él). Con `pointercancel` también vuelve a 0.
  - Un segundo puntero sobre el volante, mientras el primero lo agarra, no cambia `moveX`. Al soltar el primero vuelve a 0 (Review Focus 1).
  - `active()` pasa a verdadero al tocar el volante, igual que con los botones.
  - Modo `'tilt'` con un sensor falso: con (gx, gy) a 35° hacia la derecha, `moveX` tiende a 1. Con `visibilitychange` a oculto, o sin muestras durante 500 ms, `moveX` = 0 (Review Focus 2).
  - `setMode('tilt')` con un sensor cuyo `request()` da `false` resuelve a `'wheel'`, deja el modo en `'wheel'` y muestra el aviso «Sin permiso de movimiento: uso el volante en pantalla».
  - El selector muestra tres opciones (Volante, Inclinar, Flechas). Elegir una llama a `saveSteerMode` y cambia lo que se ve: volante o ◀ ▶, y en inclinar un indicador pequeño de giro.
  - «Frenar» y «Derrapar» siguen dando `moveY` = 1 y `action1` = 1 en los tres modos.
  - `destroy()` quita los listeners del sensor y de `visibilitychange`.
- [ ] **Step 2:** `npx vitest run tests/games/racing/touch.test.ts`. Los tests nuevos deben fallar.
- [ ] **Step 3:** Implementar en `touch.ts`. El volante es un SVG en `rc-pad-steer` con `touch-action: none`, que rota con `transform: rotate()`. El selector es un botón pequeño encima del pad que abre las tres opciones y no tapa el HUD.
- [ ] **Step 4:** `npx vitest run tests/games/racing` y `npx tsc --noEmit`. Deben pasar.
- [ ] **Step 5:** Captura a 390×844 del pad en modo volante con Playwright y `dev/racing.html` (no se commitea). Commit `feat(carreras): volante en pantalla, inclinación y selector de control`.

### Task 3: Coche según el circuito

**Files:**
- Create: `src/games/racing/car-art.ts`
- Modify: `src/games/racing/track.ts` (`TrackDef.car`), `src/games/racing/tracks.ts`, `src/games/racing/render.ts` (`drawCar` pasa a sprite con textura; polvo de tierra más marrón; marcas en nieve más marcadas), `src/games/racing/preview.ts` (icono del coche en la tarjeta).
- Test: `tests/games/racing/car-art.test.ts`; `render.test.ts` y `preview.test.ts` donde aplique.

**Interfaces:**
- Produces:
  - `export type CarStyle = 'f1' | 'rally' | 'rally-snow'` (en `track.ts`); `TrackDef.car: CarStyle`.
  - `export function carCanvas(style: CarStyle, color: number, dark: number, px: number): HTMLCanvasElement`: canvas 2D con el coche mirando a +x. La proporción del lienzo es CAR_L:CAR_W más margen para alerones y ruedas, centrado en la caja de colisión.
  - `export const CAR_STYLE_LABEL: Record<CarStyle, string> = { f1: 'Fórmula 1', rally: 'Rally', 'rally-snow': 'Rally de invierno' }`.

- [ ] **Step 1: Write the failing tests**
  - `trackById('indianapolis').car` y `trackById('monaco').car` dan `'f1'`; `trackById('amorebieta').car` da `'rally'`; `trackById('rovaniemi').car` da `'rally-snow'`.
  - `carCanvas` devuelve un canvas con ancho mayor que alto para los tres estilos. En jsdom, con el mock de canvas que ya usan los tests, se comprueba que dibuja: alguna llamada a `fill`.
  - El renderer crea una textura por equipo y estilo una sola vez: 1000 fotogramas no crean texturas nuevas. La insignia del avatar sigue encima.
  - `trackPreview('amorebieta')` incluye el icono del coche, con `aria-label` o `title` «Rally».
  - Con `base: 'dirt'` el color de las partículas es el marrón de tierra. Con `'snow'` las marcas de derrape tienen un alfa o grosor mayor que en asfalto (comparando los argumentos de `lineStyle` de los dos).
- [ ] **Step 2:** `npx vitest run tests/games/racing`. Los tests nuevos deben fallar.
- [ ] **Step 3:** Implementar.
  - F1: morro estrecho, alerón delantero ancho, ruedas fuera de la carrocería, alerón trasero y cabina abierta.
  - Rally: caja con techo, aleta trasera, faldillas y dorsal.
  - Rally de invierno: como el rally, más focos en el capó y ruedas con puntos (clavos).
  - Siempre del color del jugador (`CAR_COLORS`/`CAR_DARK`).
- [ ] **Step 4:** `npx vitest run` y `npx tsc --noEmit`. Deben pasar.
- [ ] **Step 5:** Capturas a 390×844 de un circuito de asfalto y del de tierra (no se commitean). Commit `feat(carreras): F1 en asfalto y rally en tierra y nieve`.

### Task 4: App instalable y cara a cara

**Files:**
- Create: `public/manifest.webmanifest`, `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/apple-touch-icon.png`. Los iconos se generan una vez con Playwright desde un SVG con la marca «Casa de la Ossa» o la de la web (amarillo `#ffd23f` sobre oscuro); se commitean los PNG y el SVG fuente en `public/icons/icon.svg`.
- Create: `src/ui/install-hint.ts`; `src/ui/components/h2h-line.ts`.
- Modify: `index.html` (enlaces y metas), `src/ui/screens/menu.ts` (aviso), `src/ui/catalog.ts` (`headToHeadIn`), `src/ui/components/vs-screen.ts`, `src/ui/components/outgoing-challenge.ts`, los estilos (`src/ui/styles.css`).
- Test: `tests/ui/install-hint.test.ts`, `tests/ui/catalog.test.ts` (o el existente de `headToHead`), `tests/ui/h2h-line.test.ts`, el test de `vs-screen`.

**Interfaces:**
- Produces:
  - `export function shouldShowInstallHint(env: { ua: string; standalone: boolean; dismissed: boolean }): boolean`: verdadero solo en iPhone o iPad con Safari (excluye CriOS, FxiOS, EdgiOS y webviews), sin `standalone` y sin `dismissed`.
  - `export function headToHeadIn(matches: MatchDoc[], uid: string, rival: string, game: GameId): { wins: number; draws: number; losses: number }`
  - `export function h2hText(r: { wins; draws; losses }, gameName: string): string`: con 0 partidas «Primera vez en Carreras»; si no, «Historial en Carreras: 7–3», más « (1 empate)» o « (2 empates)».
  - `export function h2hLine(p: { me: string; opp: string; game: GameId; load?: (uid: string) => Promise<MatchDoc[]> }): HTMLElement`: un `span.h2h-line` vacío que se rellena al resolver `load` (por defecto `listMatchesOf(me, 1000)`) y se queda vacío si falla.

- [ ] **Step 1: Write the failing tests**
  - `shouldShowInstallHint`: Safari de iPhone, sin instalar y sin cerrar → true. Instalada → false. Cerrada → false. Chrome en iOS (`CriOS`) → false. Android → false. Escritorio → false.
  - `headToHeadIn`: partidas de Carreras contra Bea (2 victorias, 1 derrota, 1 empate), una contra Bea en ajedrez, una contra Mario y una abandonada sin resultado (`outcomeFor` null) dan `{ wins: 2, draws: 1, losses: 1 }` (Review Focus 5).
  - `h2hText`: `{0,0,0}` → «Primera vez en Carreras»; `{7,0,3}` → «Historial en Carreras: 7–3»; `{7,1,3}` → «Historial en Carreras: 7–3 (1 empate)»; `{1,2,0}` → «… 1–0 (2 empates)».
  - `h2hLine` con un `load` que resuelve muestra el texto; con un `load` que rechaza se queda vacío y no lanza.
  - `showVs` incluye un `.h2h-line` bajo la fila de los jugadores.
  - El menú muestra el aviso de instalar solo cuando `shouldShowInstallHint` es verdadero. Al cerrarlo se guarda `install-hint-dismissed` y no vuelve.
  - Un test de que `index.html` contiene `rel="manifest"`, `apple-touch-icon` y `theme-color`. Otro de que el manifiesto es JSON válido, con `display` `standalone` y `start_url` `/casadelaossa_multiplayer/`.
- [ ] **Step 2:** Ejecutar los tests nuevos. Deben fallar.
- [ ] **Step 3:** Implementar.
  - En el flujo de reto, la línea va bajo el título del modal en cuanto se conoce el juego (revancha, o tras elegirlo).
  - Comprobar que `npm run build` copia `public/` a `dist/` con la ruta base.
- [ ] **Step 4:** `npx vitest run`, `npx tsc --noEmit` y `npm run build`. Deben pasar, y `dist/manifest.webmanifest` debe existir.
- [ ] **Step 5:** Commit `feat(app): instalable en iPhone y cara a cara al retar y en el VS`.

### Task 5: Emojis durante la partida

**Files:**
- Create: `src/core/reactions.ts`; `src/ui/components/reactions-bar.ts`.
- Modify: `src/core/contracts.ts` (`MatchSession.reactions?`), `src/core/session.ts` (envoltorio del canal en modo `'realtime'`), `src/ui/screens/match.ts` (botón, selector, burbujas y silenciar), estilos.
- Test: `tests/core/reactions.test.ts`, `tests/core/session.test.ts`, `tests/ui/reactions-bar.test.ts`.

**Interfaces:**
- Produces:
  - `export const REACTIONS = ['😂', '😱', '🔥', '👏', '😤', '🫡'] as const`
  - `export function isReactionMsg(d: unknown): d is { t: 'emo'; e: number }`: comprueba que `t` es `'emo'` y que `e` es un entero en 0..5.
  - `export function wrapWithReactions(net: NetChannel, now?: () => number): { net: NetChannel; reactions: Reactions }`. El `net` resultante entrega al juego todo lo que no sea `t: 'emo'`.
  - `Reactions = { send(i: number): boolean; on(cb: (from: 'me' | 'opponent', i: number) => void): () => void }`.
    - `send` devuelve false si no han pasado 2000 ms desde el último envío.
    - Al recibir, también se descarta lo que llegue a menos de 2000 ms del anterior del rival.
    - `on` también avisa de mis propios envíos con `from: 'me'`, para pintarlos.
  - `MatchSession.reactions?: Reactions`: solo en modo `'realtime'`.
  - `export function mountReactionsBar(p: { host: HTMLElement; reactions: Reactions; anchors: { me: HTMLElement; opp: HTMLElement } }): () => void`

- [ ] **Step 1: Write the failing tests**
  - `isReactionMsg`: `{t:'emo',e:0}` → true; `{t:'emo',e:6}`, `{t:'emo',e:1.5}`, `{t:'emo'}`, `{t:'st'}`, `null` y `'emo'` → false.
  - `wrapWithReactions`:
    - un `{t:'st',…}` llega al `onMessage` del juego;
    - un `{t:'emo',e:2}` del rival no llega al juego y sí a `reactions.on` como `('opponent', 2)`;
    - un `{t:'emo',e:9}` no llega a ninguno de los dos (Review Focus 3);
    - dos `send` con 500 ms de diferencia: el segundo devuelve false y no se envía;
    - tres emojis del rival en 1 s: solo se entrega el primero.
  - Un test que recorre los ficheros `src/games/*/protocol.ts` y comprueba que ninguno define el tipo `'emo'` (Review Focus 4).
  - `createMatchSession` en `'realtime'` expone `reactions`, y en `'turns'` no.
  - `mountReactionsBar`:
    - el botón 😀 abre las 6 reacciones;
    - al elegir una se llama a `send` y aparece una burbuja junto a `anchors.me`, que se quita a los 1,5 s;
    - una del rival aparece junto a `anchors.opp`;
    - con «Silenciar emojis» activado, las del rival no aparecen y se guarda `emoji-muted`;
    - el desmontaje quita los timers y los listeners.
  - La pantalla de partida monta la barra si `session.reactions` existe y no la monta para el ajedrez.
- [ ] **Step 2:** Ejecutar los tests nuevos. Deben fallar.
- [ ] **Step 3:** Implementar. La burbuja es DOM, absoluta y con `pointer-events: none`, y no tapa el pad. Con `prefersReducedMotion` no se anima.
- [ ] **Step 4:** `npx vitest run` y `npx tsc --noEmit`. Deben pasar.
- [ ] **Step 5:** Commit `feat(partida): reacciones con emojis en los juegos en tiempo real`.

### Task 6: Verificación con dos navegadores

**Files:** Modify las e2e existentes. No se cambia código de producto salvo por un fallo real, con su test.

- [ ] **Step 1:** Ejecutar una vez `npx firebase emulators:exec --only auth,firestore,database "node e2e/<juego>.e2e.mjs"` para racing, airhockey, basketball y futsal (en fútbol, la inestabilidad conocida: documentarla).
  - En racing, añadir al paso en vivo: A envía un emoji y B ve la burbuja del rival.
  - En racing también: con el control en modo volante, arrastrar el volante en el viewport táctil hace girar el coche.
  - En la e2e que pase por el VS, comprobar que aparece `.h2h-line` con el texto «Primera vez en …» o «Historial en …».
- [ ] **Step 2:** Capturas a 390×844 (no se commitean): carreras con el volante y el coche F1, Amorebieta con el rally, el VS con la línea de cara a cara y una burbuja de emoji.
- [ ] **Step 3:** Commit `test(e2e): volante, emojis y cara a cara`.
