# Interfaz «Estadio» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the web the "Estadio" look, with a new home menu, screens for Games (carousel), Friends, Rankings and Profile, a VS screen before each match, a result celebration and a news ticker. No changes to the challenge, ELO or presence logic.

**Architecture:** Same stack as phase 1: vanilla TS screens built with `h()` (`src/ui/dom.ts`), each exporting `render(container, params): Cleanup` and mounted by `src/ui/app.ts` through the hash router. The look lives in CSS: Estadio tokens in `styles.css` and keyframes shared by every screen. JS animates only the counter, the confetti, the carousel and the VS countdown. Statistics come from pure helpers in `src/ui/stats.ts`. The only new data is `config/menuPhoto` in Firestore and a read of recent matches.

**Tech Stack:** Vite 8, TypeScript 7, Vitest 5 (jsdom), Firebase JS SDK 13 (Firestore and RTDB), `@fontsource/anton`, `@fontsource/barlow`, Playwright (preinstalled) for the e2e test.

**Spec:** `docs/superpowers/specs/2026-12-16-interfaz-estadio-design.md`. Visual reference: the approved mockups ("Estadio" canvas). Their HTML source is in the session scratchpad and is not part of the repo. Fake data in the mockups ("Iñigo", "Ana"…) is replaced by real data.

## Global Constraints

- All user-facing text is in Spanish. Code comments are in Spanish, as in the rest of the repo.
- Colors (CSS tokens in `:root`):

  | Token | Value |
  |---|---|
  | `--pitch-a` | `#14532d` |
  | `--pitch-b` | `#166534` |
  | `--panel` | `#0a1f12` |
  | `--board` | `#000` |
  | `--board-line` | `#333` |
  | `--amber` | `#ffd23f` |
  | `--free` | `#4ade80` |
  | `--busy` | `#fbbf24` |
  | `--off` | `#9ca3af` |
  | `--win` | `#4ade80` |
  | `--loss` | `#f87171` |
  | `--draw` | `#e5e7eb` |

- Fonts: Anton for titles and figures (uppercase), Barlow for body text (400/600/700). Served from the bundle via `@fontsource`; never load from fonts.googleapis.com.
- No new UI framework or animation library. Confetti, counter and carousel are hand-written.
- `src/core`: additions only (new functions or modules). No change to existing behavior, so the phase 1 core tests stay as they are.
- `prefers-reduced-motion: reduce` turns off decorative motion. In JS it is read through `prefersReducedMotion()` (Task 1).
- Every screen except `menu` and `match` shows the yellow **‹ MENÚ** button (`href="#/menu"`) at the left of the header.
- Touch targets are at least 44 px. Text contrast is at least 4.5:1. Real `<button>` and `<a href>` elements only.
- Nothing from the group photo goes in the repo. Tests use generated images.
- After every task, the full suite is green: `npm test`, plus `npm run test:rules` whenever rules change, plus `npx tsc --noEmit`.
- Commits are in Spanish and end with the session attribution lines.

## Review Focus

1. **Leaving mid-animation.** Navigating away during the VS countdown, the confetti, the counter or the carousel animation must leave no live timers, and must not navigate or mount the game after cleanup. Tests in Task 9 and Task 10.
2. **Player with an active match.** Every Retar or JUGAR button (menu, Friends, Games, Profile) is disabled, with a tooltip explaining why, like today's lobby. Tests in Tasks 4, 5, 6 and 8.
3. **Users with little data.** No avatar means the initial is shown. No rating shows "—". A podium has fewer than 3. Rankings or history may be empty. None of this may break the layout or throw. Tests in Tasks 7 and 8.
4. **Ticker with odd data.**
   - A match whose player no longer exists in `users` shows the name "¿?".
   - An admin-resolved match uses `outcomeFor`.
   - A match without `eloDelta` is skipped.
   - Tests in Task 2.
5. **Bad photo upload.** A non-image file, an image that won't fit even at the lowest quality, or a failed write shows a Spanish error in admin and saves nothing. Tests in Task 3.

---

### Task 1: Estadio base, routes and header

**Files:**
- Modify: `package.json` (dependencies `@fontsource/anton`, `@fontsource/barlow`), `src/main.ts` (font imports), `src/ui/styles.css`, `src/ui/router.ts`, `src/ui/app.ts`
- Create: `src/ui/motion.ts`, `src/ui/components/back-button.ts`
- Test: `tests/ui/router.test.ts`, `tests/ui/app.test.ts`, `tests/ui/motion.test.ts`

**Interfaces:**
- Produces:
  - `RouteName` drops `'lobby'` and adds `'menu' | 'juegos' | 'amigos'`.
  - `PATTERNS` gains `menu: {}`, `juegos: { param: 'game', optional: true }` and `amigos: {}`. `FALLBACK` is `{ name: 'menu' }`.
  - `parseRoute('#/lobby')` returns `{ name: 'menu', params: {} }`, so old links keep working.
  - `prefersReducedMotion(): boolean` in `src/ui/motion.ts`. It uses `matchMedia('(prefers-reduced-motion: reduce)')` and returns `false` when `matchMedia` is missing.
  - `backToMenu(): HTMLAnchorElement` in `back-button.ts`: `<a class="btn-back" href="#/menu">‹ MENÚ</a>`.
  - Header CSS classes: `.app-header`, `.brand`, `.elo-chip`, `.btn-back`.
  - Shared keyframes in `styles.css`, for later tasks: `lights`, `ping`, `bounce`, `rise`, `pulse`, `grow`, `blink`.
  - A rule `@media (prefers-reduced-motion: reduce)` that cancels `animation` and `transition` on `*`.
  - Base classes: `.pitch` (striped grass background with the two lights), `.panel`, `.board`, `.btn-amber`, `.btn-ghost`, `.tag-soon`.

- [ ] **Step 1: Write the failing router and motion tests**

```ts
it('#/lobby redirige al menú', () => expect(parseRoute('#/lobby')).toEqual({ name: 'menu', params: {} }))
it('ruta desconocida o vacía → menú', () => { expect(parseRoute('')).toEqual({ name: 'menu', params: {} }); expect(parseRoute('#/xyz').name).toBe('menu') })
it('juegos con y sin juego', () => { expect(parseRoute('#/juegos')).toEqual({ name: 'juegos', params: {} }); expect(parseRoute('#/juegos/chess')).toEqual({ name: 'juegos', params: { game: 'chess' } }) })
it('amigos', () => expect(parseRoute('#/amigos')).toEqual({ name: 'amigos', params: {} }))
it('routeHash de las nuevas', () => { expect(routeHash('menu')).toBe('#/menu'); expect(routeHash('juegos', { game: 'chess' })).toBe('#/juegos/chess') })
// motion.test.ts
it('sin matchMedia → false', () => { vi.stubGlobal('matchMedia', undefined); expect(prefersReducedMotion()).toBe(false) })
it('con reduce → true', () => { vi.stubGlobal('matchMedia', () => ({ matches: true })); expect(prefersReducedMotion()).toBe(true) })
```

- [ ] **Step 2: Write the failing app header tests** (in `tests/ui/app.test.ts`, using the file's existing harness)

  - `en #/menu la cabecera no tiene .btn-back`
  - `en #/rankings la cabecera tiene un .btn-back con href "#/menu"`
  - `en #/match/x no hay .btn-back`
  - `.elo-chip muestra "NOMBRE · 1284"`: give the user doc a chess rating of 1284 with ≥5 games, so `globalRating` returns 1284. Without a global rating it shows "NOMBRE · —".
  - `el enlace Admin solo aparece si isAdmin`
  - `el botón Salir cierra sesión`: keep the existing test, renaming "Cerrar sesión" to "Salir".
  - Existing app tests that navigate to `#/lobby` now expect `#/menu`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/router.test.ts tests/ui/app.test.ts tests/ui/motion.test.ts`
Expected: FAIL (route `menu` does not exist, no `.btn-back`).

- [ ] **Step 4: Implement**

  1. `npm i @fontsource/anton @fontsource/barlow`. In `src/main.ts`, import `@fontsource/anton/400.css` and `@fontsource/barlow/{400,600,700}.css`.
  2. Rewrite the tokens and base of `styles.css` with the Global Constraints values. Leave the screen-specific rules that later tasks replace.
  3. Router changes as listed under Interfaces.
  4. `app.ts`:
     - The new header is: brand (`href="#/menu"`, text "CASA DE LA OSSA" with "OSSA" in amber), the back slot, the `.elo-chip`, the Admin link if admin, and the **Salir** button.
     - The text nav (Lobby/Rankings/Perfil) goes away.
     - `renderRoute` shows `backToMenu()` when the route is not `menu` or `match`.
     - `case 'menu'` renders the existing `lobby.ts` until Task 4.
     - `case 'juegos'` and `case 'amigos'` render `lobby.ts` temporarily too.
     - Every internal redirect to `'#/lobby'` becomes `'#/menu'`.
  5. Screen transition: every screen mounted in `.app-outlet` enters with a fade and a 12 px slide over 200 ms, via the `screen-in` keyframe on `.app-outlet > *`. It is turned off with reduced motion.
  6. Search the code for `#/lobby` in `href` attributes and `navigate` calls, and change them to `#/menu`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS, everything green.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat(ui): base Estadio, rutas menu/juegos/amigos y cabecera con ‹ MENÚ"
```

---

### Task 2: Statistics helpers

**Files:**
- Create: `src/ui/stats.ts`
- Test: `tests/ui/stats.test.ts`

**Interfaces:**
- Consumes: `MatchWithId` (`src/core/matches.ts`), `outcomeFor` and `gameName` (`src/ui/catalog.ts`), `UserDoc` and `Rating`.
- Produces (all pure; dates come from `finishedAt?.toMillis()`, and an applied match without `finishedAt` is ignored):
  - `currentStreak(matches: MatchWithId[], uid: string): number`
    - Only `status === 'applied'` matches where `uid` plays, newest first by `finishedAt`.
    - Counts consecutive `outcomeFor === 'win'`. The first draw or loss stops the count.
  - `trend(matches: MatchWithId[], uid: string, game: GameId, sinceMs: number): number | null`
    - Sum of `eloDelta[uid]` over applied matches of `game` with `finishedAt >= sinceMs`.
    - Returns `null` when there are none.
  - `eloSeries(matches: MatchWithId[], uid: string, game: GameId, current: number): number[]`
    - Applied matches of `game` with `uid` and with `eloDelta`, oldest to newest.
    - Returns `n + 1` points: the last is `current`, and each earlier point is the previous one minus that match's delta.
    - Returns `[current]` when there are no matches.
  - `tickerItems(matches: MatchWithId[], names: Map<string, string>): string[]`, all in uppercase:
    - Up to 10 results, newest first: `"ANA GANA A LUIS · AJEDREZ · +18"` (the winner's delta), or `"TABLAS ENTRE ANA Y LUIS · AJEDREZ"`.
    - Then one item per player with `currentStreak >= 3`: `"PABLO, RACHA DE 4 VICTORIAS"`.
    - An unknown name is `"¿?"`. Matches without `eloDelta` or not applied are skipped.
  - `totalRecord(user: UserDoc): { wins: number; draws: number; losses: number }`: sum over every `ratings` entry.
  - `wrapIndex(i: number, n: number): number`: `((i % n) + n) % n`.

- [ ] **Step 1: Write the failing tests**

  Use a factory `mm({ id, game, players, winner | 'draw', delta, at, status?, resolution? })` that builds agreeing `reports` and `eloDelta`. Cases:

  - `currentStreak`:
    - W, W, L (newest first) → 2;
    - D, W → 0;
    - the run is broken by an `annulled` match → it is ignored, so W, annulled, W → 2;
    - no matches → 0.
  - `trend`:
    - +18 and −6 inside the window plus +30 outside → 12;
    - another game is ignored;
    - nothing → `null`.
  - `eloSeries`: deltas +20, −10, +15 with current 1225 → `[1200, 1220, 1210, 1225]`.
  - `tickerItems`:
    - Ana beats Luis +18 → `"ANA GANA A LUIS · AJEDREZ · +18"`;
    - a draw → `"TABLAS ENTRE ANA Y LUIS · AJEDREZ"`;
    - a uid missing from `names` → `"¿?"`;
    - admin resolution (reports disagree, `eloDelta` decides) → correct winner;
    - 12 matches → 10 results;
    - Pablo with 3 wins in a row → includes `"PABLO, RACHA DE 3 VICTORIAS"`.
  - `totalRecord`: chess 3/1/2 and billiards 1/0/0 → `{ wins: 4, draws: 1, losses: 2 }`.
  - `wrapIndex`: `(-1, 7)` → 6 and `(7, 7)` → 0.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/stats.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement `src/ui/stats.ts`** with the signatures above.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/ui/stats.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/stats.ts tests/ui/stats.test.ts && git commit -m "feat(ui): ayudantes de estadísticas (racha, tendencia, serie ELO, rótulo)"
```

---

### Task 3: New data (menu photo and recent matches) and the admin section

**Files:**
- Modify: `firestore.rules`, `src/core/matches.ts`, `src/ui/screens/admin.ts`
- Create: `src/core/menu-photo.ts`, `src/ui/image.ts`
- Test: `tests/rules/menu-photo.test.ts`, `tests/core/matches.test.ts` (or an emulator test next to the existing ones), `tests/ui/image.test.ts`, `tests/ui/admin.test.ts`

**Interfaces:**
- Produces:
  - `MENU_PHOTO_MAX = 700_000` (characters) and `MENU_PHOTO_PREFIX = 'data:image/jpeg;base64,'` in `menu-photo.ts`.
  - `watchMenuPhoto(cb: (dataUrl: string | null) => void, fb?: FirebaseHandles): () => void`. Uses `onSnapshot` on `config/menuPhoto` with `listenError('foto del menú')`.
  - `saveMenuPhoto(dataUrl: string, fb?): Promise<void>`. Does `setDoc` of `{ data, updatedAt: serverTimestamp() }`.
  - `clearMenuPhoto(fb?): Promise<void>`. Does `deleteDoc`.
  - `watchRecentMatches(sinceMs: number, cb: (list: MatchWithId[]) => void, fb?): () => void` in `matches.ts`.
    - The query is `where('finishedAt', '>=', Timestamp.fromMillis(sinceMs))`.
    - On the client it keeps `status === 'applied'` and sorts by `finishedAt` descending.
  - `compressImage(file: Blob, opts?: { maxWidth?: number; maxChars?: number; encode?: (canvas: HTMLCanvasElement, quality: number) => string; load?: (file: Blob) => Promise<CanvasImageSource & { width: number; height: number }> }): Promise<string>` in `src/ui/image.ts`.
    - Defaults: `maxWidth` 1200 and `maxChars` = `MENU_PHOTO_MAX`.
    - Scales down to the max width keeping proportions, then encodes as JPEG at quality 0.85, 0.75 … down to 0.45.
    - Returns the first result that fits.
    - Throws `new Error('imagen-demasiado-grande')` if none fits, and `new Error('no-es-imagen')` if `file.type` does not start with `image/`.
  - Firestore rules for `config/menuPhoto`:
    - read: `allowed()`.
    - create and update: `isAdmin()` and `hasExactly(data, ['data', 'updatedAt'])` and `data.data is string` and `data.data.size() <= 700000` and `data.data.matches('^data:image/jpeg;base64,.*')` and `data.updatedAt == request.time`.
    - delete: `isAdmin()`.

- [ ] **Step 1: Write the failing rules tests** (`tests/rules/menu-photo.test.ts`, using the helpers in `tests/rules/helpers/`)

  - A member can read.
  - Outsiders cannot read.
  - Admin creates with a valid prefix and `serverTimestamp()`: OK.
  - A non-admin member cannot write.
  - Admin with an extra key: denied.
  - Admin with `data:image/png;base64,` prefix: denied.
  - Admin with 700 001 characters: denied.
  - Admin with exactly 700 000 characters: OK.
  - Admin with a client `updatedAt`: denied.
  - Admin delete: OK.
  - Member delete: denied.
  - Also: a member can run the `finishedAt >=` query over `matches` (it is already readable, but pin it down).

- [ ] **Step 2: Write the failing unit and UI tests**

  - `image.test.ts`, with `encode` and `load` stubs:
    - a 3000×2000 image is scaled to 1200×800 (check the canvas `width` and `height`);
    - the first quality that fits is used (the stub returns a long string until q=0.65 → the result is from 0.65);
    - none fits → rejects `imagen-demasiado-grande`;
    - `text/plain` → `no-es-imagen`.
  - `admin.test.ts`, "Foto del menú" section with `compressImage` and `saveMenuPhoto` mocked:
    - choosing a file calls `saveMenuPhoto` with the result and shows the preview;
    - compression error → shows «La imagen es demasiado grande incluso comprimida.» and does not save;
    - non-image → «Ese archivo no es una imagen.»;
    - `saveMenuPhoto` rejects → «No se pudo guardar la foto.»;
    - «Quitar foto» calls `clearMenuPhoto`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm run test:rules` and `npx vitest run tests/ui/image.test.ts tests/ui/admin.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement** the rules, `menu-photo.ts`, `watchRecentMatches`, `image.ts`, and the «Foto del menú» section in admin: a file input `accept="image/*"`, an `<img>` preview, the «Quitar foto» button, and a `role="status"` message.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run test:rules && npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat: foto del menú (config/menuPhoto) y lectura de partidas recientes"
```

---

### Task 4: Home menu and news ticker

**Files:**
- Create: `src/ui/screens/menu.ts`, `src/ui/components/ticker.ts`
- Delete: `src/ui/screens/lobby.ts`. Move its `sortFriends`, `outcomeFor` and `headToHead` tests from `tests/ui/lobby.test.ts` to `tests/ui/friends.test.ts`.
- Modify: `src/ui/app.ts` (`case 'menu'`), `src/ui/styles.css`
- Test: `tests/ui/menu.test.ts`, `tests/ui/ticker.test.ts`

**Interfaces:**
- Consumes:
  - `watchUsers`, `watchPresence`, `watchActiveMatches`, `listMatchesOf`, `watchMenuPhoto`, `watchRecentMatches`;
  - `sortFriends`, `startChallengeFlow` (without `game`, so it opens the game selector);
  - `currentStreak`, `tickerItems`, `rankings(users, 'global')`, `globalRating`, `avatarThumb`, `gameIcon`, `GAME_CATALOG`, `getGame`.
- Produces:
  - `render(container: HTMLElement, params: { uid: string }): Cleanup` in `menu.ts`.
  - `mountTicker(host: HTMLElement): () => void` in `ticker.ts`. It watches `watchRecentMatches(Date.now() - 7 * 86_400_000)` and `watchUsers`.
    - The element has class `.ticker`. Its content is duplicated so the loop is seamless.
    - Hidden (`hidden`) when there are no items.
    - With reduced motion it shows only the first item, without animation.
  - Classes: `.menu-grid`, `.tile-play`, `.tile-friends`, `.tile-rank`, `.tile-profile`.
    - `.tile-play` takes `--photo: url(<dataUrl>)` as an inline custom property, and the photo is applied from CSS with the dark gradient.
    - Without a photo, the class `.no-photo` gives the green and amber gradient.

- [ ] **Step 1: Write the failing tests**

  Mock `src/core/*`, as `lobby.test` and `app.test` already do.

  - `menu.test.ts`:
    - «Hola, {name}».
    - The ¡A jugar!! tile is an `<a href="#/juegos">` with the text «7 JUEGOS · 2 AMIGOS LIBRES» when 2 friends are `online`.
    - With a photo, the tile has a `--photo` property containing the dataUrl; without one, it has `.no-photo`.
    - Friends tile:
      - its link «ver todos ›» points to `#/amigos`;
      - order: free, then playing, then offline;
      - only free friends have a «Retar» button, and clicking it calls `startChallengeFlow({ me, opponent })` without `game`;
      - with an active match of mine, the buttons are disabled and have a `title`.
    - Rankings tile: `href="#/rankings"`, and the podium shows the top 3 by global rating (fewer if there are fewer).
    - Profile tile: `href="#/profile/{uid}"`, shows the global rating or «—», and the «Racha de 3» badge only when `currentStreak >= 2`.
    - Cleanup unsubscribes every watcher.
  - `ticker.test.ts`:
    - pass matches through the mocked `watchRecentMatches` → shows the text from `tickerItems`;
    - no items → `hidden`;
    - reduced motion → a single item;
    - the returned cleanup unsubscribes.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/menu.test.ts tests/ui/ticker.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

  - Follow the `Menu.dc.html` mockup: a 10-column, 2-row grid on desktop, with spans 5/3/2/2.
  - Below 900 px it becomes one column: ¡A jugar!!, Amigos, then Clasificación and Perfil side by side.
  - Delete `lobby.ts`. The `juegos` and `amigos` routes temporarily render `menu.ts` until Tasks 5 and 6.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): menú inicial con mosaico, foto y rótulo de noticias"
```

---

### Task 5: Games (carousel)

**Files:**
- Create: `src/ui/screens/games.ts`
- Modify: `src/ui/app.ts` (`case 'juegos'`), `src/ui/styles.css`
- Test: `tests/ui/games.test.ts`

**Interfaces:**
- Consumes: `GAME_CATALOG`, `getGame`, `wrapIndex`, `ratingOf`, `watchUsers`, `watchPresence`, `watchActiveMatches`, `sortFriends`, `openModal`, `startChallengeFlow({ me, opponent, game })`, `navigate`, `routeHash`.
- Produces: `render(container: HTMLElement, params: { uid: string; game?: string }): Cleanup`.
  - The selected game comes from `params.game` when it is a valid `GameId`, otherwise index 0.
  - Changing the game calls `navigate(routeHash('juegos', { game }), { replace: true })`.

- [ ] **Step 1: Write the failing tests**

  - Initial state:
    - `#/juegos` without a game → the chess card, «JUEGO 1 DE 7»;
    - `{ game: 'billiards' }` → billiards, «JUEGO 6 DE 7»;
    - an invalid game → chess.
  - Navigation:
    - the › button moves forward, and ‹ from the first goes to the seventh;
    - ArrowRight and ArrowLeft on the screen move too;
    - clicking a thumbnail selects it;
    - every change calls `navigate` with replace;
    - the `aria-live` region announces the name.
  - Card figures: «TU ELO» from `ratingOf` (or «—» without games), «PARTIDAS», and «RIVALES LIBRES» = number of friends `online`.
  - Button:
    - a game without a module → «PRÓXIMAMENTE», disabled;
    - JUGAR opens a modal with the free friends, and choosing one calls `startChallengeFlow` with the selected `game` and closes the modal;
    - nobody free → «No hay nadie libre ahora mismo»;
    - with an active match of mine, JUGAR is disabled with a `title`.
  - Swipe: `pointerdown` then `pointerup` 60 px to the left → next. 20 px does nothing.
  - Cleanup removes the keyboard listener (an ArrowRight after cleanup does not call `navigate`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/games.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

  - Follow the `JuegosCarrusel.dc.html` mockup: rays turning in the game color, the giant icon swaying, and JUGAR pulsing.
  - The swipe threshold is 50 px.
  - The keyboard listener goes on `document` and is removed in cleanup.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): pantalla Juegos en carrusel con reto a un amigo libre"
```

---

### Task 6: Friends

**Files:**
- Create: `src/ui/screens/amigos.ts`
- Modify: `src/ui/app.ts` (`case 'amigos'`), `src/ui/styles.css`
- Test: `tests/ui/amigos.test.ts`

**Interfaces:**
- Consumes: `watchUsers`, `watchPresence`, `watchActiveMatches`, `sortFriends`, `startChallengeFlow({ me, opponent, game })`, `ratingOf`, `avatarThumb`, `GAME_CATALOG`, `getGame`.
- Produces: `render(container: HTMLElement, params: { uid: string }): Cleanup`.

- [ ] **Step 1: Write the failing tests**

  - Chips «Retar a:»:
    - one per game;
    - only those with a module are enabled;
    - the first available one is selected (`aria-pressed="true"`).
  - Cards:
    - one per friend, in `sortFriends` order;
    - each shows its state («Conectado · libre», «Jugando», «Desconectado») and «ELO n» for the selected game (or «—»);
    - offline friends have `.is-off`.
  - «Retar a Ajedrez»:
    - only on free friends;
    - clicking it calls `startChallengeFlow` with `game: 'chess'`, straight away;
    - with an active match of mine, it is disabled with a `title`.
  - Cleanup unsubscribes everything.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/amigos.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** following the `Amigos.dc.html` mockup: 5 columns on desktop, 2 below 900 px, 1 at 360 px.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): pantalla Amigos con reto directo por juego"
```

---

### Task 7: Rankings

**Files:**
- Modify: `src/ui/screens/rankings.ts` (rewrite), `src/ui/styles.css`
- Test: `tests/ui/rankings.test.ts` (new)

**Interfaces:**
- Consumes: `rankings(users, g)`, `watchUsers`, `watchRecentMatches(now − 7 days)`, `trend`, `avatarThumb`, `GAME_CATALOG`, `routeHash`.
- Produces: the same `render(container, params: { game?: string; uid: string }): Cleanup`.
  - Tabs are links to `#/rankings` (global) and `#/rankings/{game}`.

- [ ] **Step 1: Write the failing tests**

  - Tabs:
    - 8 tabs, «Global» first;
    - the active one has `aria-current="page"`;
    - an invalid `game` is treated as global.
  - Podium:
    - shows the top 3 in the visual order 2.º, 1.º, 3.º, with avatar, name and ELO;
    - the 1.º has the `.crown` crown;
    - with 2 ranked players, only 2 columns;
    - with 0 → «Todavía nadie ha jugado a Ajedrez» (in global: «Todavía no hay nadie en la clasificación global»).
  - Table:
    - rows from the 4.º on, with position, name, ELO and games;
    - my row has `.is-me`;
    - only unranked players (null value) are left out.
  - Trend (per game only, not in global):
    - +12 → «▲ 12» with `.up`;
    - −6 → «▼ 6» with `.down`;
    - null → «—».
  - Clicking a row or podium player goes to `#/profile/{uid}` (it is a link).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/rankings.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

  - Follow the `Clasificacion.dc.html` mockup.
  - The podium columns grow staggered, using the `grow` keyframe.
  - Below 900 px the podium sits above the table, and the table scrolls inside its box.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): clasificación con podio, tabla y tendencia de 7 días"
```

---

### Task 8: Profile

**Files:**
- Modify: `src/ui/screens/profile.ts` (rewrite), `src/ui/styles.css`
- Test: `tests/ui/profile.test.ts` (new)

**Interfaces:**
- Consumes: `watchUsers`, `listMatchesOf(uid, 50)`, `watchPresence`, `watchActiveMatches(me)`, `currentStreak`, `eloSeries`, `totalRecord`, `rankings(users, 'global')`, `ratingOf`, `outcomeFor`, `REASON_TEXT`, `formatDelta`, `avatarCanvas`, `startChallengeFlow`.
- Produces: the same `render(container, params: { uid: string; me: string }): Cleanup`.

- [ ] **Step 1: Write the failing tests**

  - Card:
    - shows name, global ELO (or «—»), «n.º GLOBAL» (or «—» if unranked) and wins/draws/losses from `totalRecord`;
    - the streak badge only appears with `currentStreak >= 2`.
  - Chart:
    - the game selector chooses, by default, the game with most games played;
    - the SVG has a `<path>` whose number of points is `eloSeries(...).length`;
    - with no games anywhere → «Aún no hay partidas».
  - «ELO por juego»: 7 rows, with «—» where there is no rating.
  - «Últimas partidas»:
    - at most 10, only `applied` ones;
    - each has a V/E/D box, «contra {rival}», game, `REASON_TEXT` (or «Resuelta por el admin» when there is `resolution`), and the colored delta;
    - an unknown rival → «¿?».
  - Another player's profile:
    - with that player `online` and me without an active match → a «Retar» button that calls `startChallengeFlow({ me, opponent })`;
    - offline or playing → no button;
    - me busy → disabled.
  - My own profile → no Retar.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/profile.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

  - Follow the `Perfil.dc.html` mockup.
  - The chart is an inline SVG that draws itself with `stroke-dasharray` and the `draw` keyframe (added here).
  - The bars use the `fill` keyframe.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): perfil con tarjeta, gráfica de ELO, barras e historial"
```

---

### Task 9: VS screen

**Files:**
- Create: `src/ui/components/vs-screen.ts`
- Modify: `src/ui/screens/match.ts` (only `start`: the game is mounted after the VS), `src/ui/styles.css`
- Test: `tests/ui/vs-screen.test.ts`, `tests/ui/match.test.ts`

**Interfaces:**
- Consumes: `prefersReducedMotion`, `avatarCanvas`, `gameIcon`, `gameName`, `ratingOf`.
- Produces:
  - `VS_WINDOW_MS = 20_000` and `VS_KEY = (matchId: string) => 'vs-visto:' + matchId`.
  - `shouldShowVs(matchId: string, createdAtMs: number | null, now: number, storage: Pick<Storage, 'getItem'>): boolean`. True when `createdAtMs !== null`, `now - createdAtMs < 20_000` and the key is not set.
  - `markVsSeen(matchId: string, storage: Pick<Storage, 'setItem'>): void`.
  - `showVs(host: HTMLElement, p: { me: UserDoc; opp: UserDoc; game: GameId }): { done: Promise<void>; cancel: () => void }`.
    - Overlay `.vs-screen` with `role="status"`.
    - Sequence: entrance (600 ms), then «3», «2» and «1» at 700 ms each, then «¡YA!» (500 ms), then it removes itself and resolves.
    - With reduced motion: a static card for 1500 ms.
    - `cancel()` clears the timers, removes the overlay and never resolves `done`.

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()`)

  - `shouldShowVs`:
    - created 5 s ago and not seen → true;
    - 25 s ago → false;
    - `null` → false;
    - already seen → false.
  - `showVs`:
    - shows both names, «VS», the ELO of each in that game, and the game name;
    - after 600 ms «3», after 1300 ms «2», after 2000 ms «1», after 2700 ms «¡YA!»;
    - at 3200 ms `done` resolves and the overlay is gone;
    - with reduced motion it resolves at 1500 ms with no numbers;
    - `cancel()` at 1000 ms → no overlay, no pending timers (`vi.getTimerCount() === 0`), and `done` does not resolve.
  - `match.test`:
    - a fresh active match → `.vs-screen` appears and the game module is **not** mounted until `done`;
    - a resumed match (`createdAt` 60 s ago) → the module mounts without VS;
    - leaving the screen during the VS → `cancel` is called and the module is never mounted;
    - the `sessionStorage` key is set when the VS starts.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/vs-screen.test.ts tests/ui/match.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

  - In `match.ts` `start()`: if `shouldShowVs(id, m.createdAt?.toMillis() ?? null, Date.now(), sessionStorage)`, call `markVsSeen`, open `showVs` on the screen container, and mount the game only in `done.then`, provided `!disposed`.
  - The cleanup calls `cancel`.
  - The match header (player cards) is shown after the VS.
  - Nothing else in `match.ts` changes: abandonment, reports and the rest keep working the same.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS (all existing `match.test` tests included).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): pantalla VS con cuenta atrás antes de cada partida"
```

---

### Task 10: Result with celebration

**Files:**
- Create: `src/ui/components/confetti.ts`, `src/ui/components/count-up.ts`
- Modify: `src/ui/screens/result.ts`, `src/ui/styles.css`
- Test: `tests/ui/count-up.test.ts`, `tests/ui/confetti.test.ts`, `tests/ui/result.test.ts` (new)

**Interfaces:**
- Consumes: `watchMatch`, `watchUsers`, `ratingOf`, `outcomeFor`, `listMatchesOf`, `currentStreak`, `prefersReducedMotion`, `GAME_CATALOG` (game color), `startChallengeFlow` (rematch, as today).
- Produces:
  - `countUp(el: HTMLElement, from: number, to: number, ms: number): () => void`.
    - Animates `el.textContent` from `from` to `to` with `requestAnimationFrame` and ease-out.
    - With reduced motion it writes `to` straight away.
    - Returns a cancel function.
  - `launchConfetti(host: HTMLElement, colors: string[], ms = 2000): () => void`.
    - A `<canvas class="confetti">` covering the host, with about 120 particles, removed at the end.
    - With reduced motion it does nothing.
    - Returns a cancel function.

- [ ] **Step 1: Write the failing tests**

  Use fake timers and a mocked `requestAnimationFrame`.

  - `countUp`:
    - goes from 1200 to 1218: at the end the text is «1218», and at half time it is between the two;
    - reduced motion → «1218» straight away;
    - cancel stops it.
  - `confetti`:
    - creates a `.confetti` canvas and removes it after 2000 ms;
    - cancel removes it immediately;
    - reduced motion → creates nothing.
  - `result.test`, with an `applied` match:
    - Win:
      - «¡HAS GANADO!»;
      - `.is-win`;
      - confetti launched with the game color;
      - the counter goes from new ELO − delta to the new ELO;
      - «+18» in green.
    - Loss: «HAS PERDIDO», `.is-loss` with the `shake` class, no confetti, «−14».
    - Draw: «TABLAS», no confetti.
    - Streak: `currentStreak >= 2` → «Racha de N».
    - The existing texts stay the same:
      - `disputed` → «Resultado en disputa, lo revisará el administrador.»;
      - `annulled` → «No cuenta para el ranking.»;
      - `finished` → «Aplicando el ELO…».
      - None of these three show a celebration.
    - Buttons: «Revancha» (same behavior as today), «Ver clasificación» → `#/rankings/{game}`.
    - Leaving during the counter or confetti → both cancel (no canvas left, no timers).
    - The celebration fires only once, even if the match snapshot arrives several times.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/count-up.test.ts tests/ui/confetti.test.ts tests/ui/result.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** the two components and the new `result.ts`, keeping its current state logic (`paint`) and changing its presentation.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): resultado con confeti, contador de ELO y racha"
```

---

### Task 11: Restyle of the remaining screens and the challenge notices

**Files:**
- Modify: `src/ui/screens/{login,denied,session-error,avatar-editor,match,admin}.ts` (only classes and decorative markup), `src/ui/components/{challenge-toast,outgoing-challenge,active-match-banner,modal}.ts`, `src/ui/styles.css`, `src/games/chess/chess.css` (only so it fits the dark green panel, without touching the board colors)
- Test: the existing ones (`challenge-toast`, `outgoing-challenge`, `match`, `admin`, `app`, `sign-in-helpers`) plus the new assertions below

**Interfaces:**
- Consumes: Task 1 tokens and classes.
- Produces: no new API. The incoming challenge notice gains the structure `.toast-board` > `.toast-title` («RETO DE {NOMBRE} · {JUEGO}»), `.toast-vs` («{NOMBRE} VS TÚ») and the Aceptar button with a mm:ss countdown («ACEPTAR · 00:24»).

- [ ] **Step 1: Write the failing tests**

  - `challenge-toast.test`:
    - the title is «RETO DE ANA · AJEDREZ»;
    - `.toast-vs` contains «ANA» and «TÚ»;
    - the button reads «ACEPTAR · 00:24» with 24 s left;
    - all existing behavior tests (decline, expiry, disconnected challenger) still pass unchanged.
  - `outgoing-challenge.test`: the wait text keeps its behavior and adopts the board style (`.toast-board`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/ui/challenge-toast.test.ts tests/ui/outgoing-challenge.test.ts`
Expected: FAIL in the new assertions only.

- [ ] **Step 3: Implement** the restyle:
  - Login: pitch background, «CASA DE LA OSSA» in Anton, the Google button in amber.
  - Denied and error: a `board` panel.
  - Avatar editor and admin: panels and buttons in the new style.
  - Match: the player header as two marker cards with the blinking «VS».

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(ui): estilo Estadio en login, avatar, partida, admin y avisos de reto"
```

---

### Task 12: Mobile, end-to-end test and screenshots

**Files:**
- Modify: `src/ui/styles.css` (whatever responsive adjustments are left)
- Create: `e2e/estadio.e2e.mjs` (a Playwright script against the emulators and `vite dev` with `VITE_USE_EMULATORS`, reusing the phase 1 dev sign-in). It does not run in `npm test`. Run it by hand with `node e2e/estadio.e2e.mjs`.
- Test: the script itself

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the e2e script.** Two browser contexts (A and B) and one admin, with these steps:
  1. The admin uploads a generated photo (a 1600×1200 canvas with a gradient, as a JPEG) in Admin. The menu then shows the photo.
  2. A goes to the menu, then «ELEGIR JUEGO», then Juegos, picks Ajedrez, presses JUGAR, picks B, and the challenge is sent.
  3. B accepts the notice. Both see `.vs-screen` with «3», and then the board.
  4. Fool's mate. A sees «¡HAS GANADO!» with the counter at 1220, and B sees «HAS PERDIDO».
  5. Back in the menu, the ticker contains «GANA A» and the Rankings tile shows A first.
  6. A in Amigos sees B as «Conectado · libre». Rankings shows the podium. A's Profile shows the result in «Últimas partidas».
  7. Reloading A in the middle of a new match does **not** show the VS again.

  Screenshots at `deviceScaleFactor: 2` of menu, games, friends, rankings, profile, VS, result and the notice, at 1280×800 and on an iPhone 13, saved to `e2e/shots/` (gitignored).

- [ ] **Step 2: Run it and fix the responsive problems the screenshots reveal**

  Run: `npx firebase emulators:exec --only auth,firestore,database "node e2e/estadio.e2e.mjs"`
  Expected: every step OK. In the mobile screenshots nothing overflows horizontally: check that `document.documentElement.scrollWidth <= innerWidth` on every screen.

- [ ] **Step 3: Full verification**

Run: `npm test && npm run test:rules && npx tsc --noEmit && npm run build`
Expected: all green, and the build contains no `fonts.googleapis.com` (`grep -r googleapis dist/` returns nothing).

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "test(e2e): recorrido Estadio completo y ajustes de móvil"
```
