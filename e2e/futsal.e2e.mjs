/**
 * Fútbol sala entre dos navegadores, contra los emuladores y `vite dev`.
 * No forma parte de `npm test`. Se lanza a mano:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/futsal.e2e.mjs"
 *
 * Mismo andamiaje que e2e/airhockey.e2e.mjs: arranca su propio `vite dev` (con
 * VITE_USE_EMULATORS=true), vacía los emuladores, siembra la lista blanca y
 * entra con correos ficticios. En modo emuladores el partido se acorta con
 * `localStorage['fs-match-ms']`, el transporte en uso se lee en
 * `.fs-root[data-transport]`, la última vista del juego queda en
 * `window.__fsView` y `localStorage['net-force-relay']` desactiva WebRTC.
 * Capturas en e2e/shots/ (fuera de git), escritorio 1280×800 e iPhone 13, a deviceScaleFactor 2.
 *
 * Cómo se consigue un gol (Ana = anfitrión, ataca la portería de arriba, y = 0):
 * Ana pulsa teclas según la vista del juego (`__fsView.world`). Sin balón, corre hacia él.
 * Con el balón, lo sube por una columna lateral (x = 225 o 375, alternando en cada intento)
 * hasta y = 150, se para, mantiene Espacio 1 s (carga máxima), gira 45° hacia la
 * portería pulsando también D y S/W (el campo se ve en horizontal: D = hacia la portería
 * rival, S/W = ±x del mundo) y suelta Espacio: tiro diagonal a corta distancia, con
 * el portero (que sigue al balón en x) fuera de sitio. Un tiro recto a media distancia se lo
 * para siempre, incluso el «fácil». Tras cada chute vuelve a por el balón y reintenta hasta
 * que el partido acaba. Bea no se mueve.
 */
import { execSync, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
function loadPlaywright() {
  try {
    return require('playwright')
  } catch {
    return require(join(execSync('npm root -g').toString().trim(), 'playwright'))
  }
}
const { chromium, devices } = loadPlaywright()

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'e2e', 'shots')
const PROJECT = 'casadelaossa-multiplayer'
const RTDB_NS = 'casadelaossa-multiplayer-default-rtdb'
const PORT = 5199
const BASE = `http://127.0.0.1:${PORT}/casadelaossa_multiplayer/`

const ANA = 'ana@example.com'
const BEA = 'bea@example.com'

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
const IPHONE = { ...devices['iPhone 13'], deviceScaleFactor: 2 }

// ---------------------------------------------------------------- utilidades

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

async function http(method, url, body) {
  const res = await fetch(url, { method, headers: OWNER, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
  return res
}

/** Vacía los tres emuladores y siembra config/allowlist y su espejo en RTDB. */
async function seed() {
  await http('DELETE', `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`)
  await http('DELETE', `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`)
  const emails = [ANA, BEA]
  const arr = (list) => ({ arrayValue: { values: list.map((e) => ({ stringValue: e })) } })
  await http('PATCH', `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/config/allowlist`, {
    fields: { emails: arr(emails), admins: arr([]) },
  })
  const key = (e) => e.replaceAll('.', ',')
  await http('PUT', `http://127.0.0.1:9000/.json?ns=${RTDB_NS}`, {
    allowlist: Object.fromEntries(emails.map((e) => [key(e), true])),
  })
}

/** Estado del documento matches/{id} leído con privilegios de propietario. */
async function matchStatus(id) {
  const res = await http('GET', `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/matches/${encodeURIComponent(id)}`)
  return (await res.json()).fields?.status?.stringValue
}

function startVite() {
  const proc = spawn(join(ROOT, 'node_modules', '.bin', 'vite'), ['--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT,
    env: { ...process.env, VITE_USE_EMULATORS: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  proc.stdout.on('data', (d) => (log += d))
  proc.stderr.on('data', (d) => (log += d))
  proc.log = () => log
  return proc
}

async function waitForServer(url, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* aún no */
    }
    if (Date.now() > end) throw new Error('vite no arranca en ' + url)
    await new Promise((r) => setTimeout(r, 300))
  }
}

/** Al fallar un paso se captura cada página abierta (e2e/shots/fallo-fs-*.png). */
let openBrowser = null
async function failureShots() {
  let i = 0
  for (const ctx of openBrowser?.contexts() ?? []) {
    for (const page of ctx.pages()) await page.screenshot({ path: join(SHOTS, `fallo-fs-${++i}.png`) }).catch(() => {})
  }
}

let stepNo = 0
async function step(name, fn) {
  stepNo++
  const t0 = Date.now()
  try {
    await fn()
    console.log(`OK   ${stepNo}. ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
  } catch (err) {
    console.log(`FALLO ${stepNo}. ${name}`)
    await failureShots()
    throw err
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const go = (page, hash) => page.evaluate((h) => (location.hash = h), hash)
const text = (page, sel) => page.locator(sel).first().innerText()

/** La pantalla de resultado muestra la tabla de estadísticas («Tú» / «Rival») con su primera fila. */
async function expectStatsTable(page, firstLabel) {
  await page.locator('.result-stats').waitFor({ timeout: 15_000 })
  const heads = (await page.locator('.result-stats thead th').allInnerTexts()).map((t) => t.trim().toLowerCase())
  if (!heads.includes('tú') || !heads.includes('rival')) throw new Error('cabeceras de estadísticas: ' + heads.join('|'))
  const labels = (await page.locator('.result-stats tbody th').allInnerTexts()).map((t) => t.trim())
  if (labels[0] !== firstLabel) throw new Error(`primera fila de estadísticas: «${labels[0]}» (se esperaba «${firstLabel}»)`)
}

/** Entra con el formulario de prueba y, si es la primera vez, crea el avatar. Termina en el menú. */
async function signIn(page, email) {
  await page.goto(BASE + '#/menu')
  await page.locator('.dev-sign-in input[name=email]').fill(email)
  await page.locator('.dev-sign-in button[type=submit]').click()
  const first = await Promise.race([
    page.locator('.screen-menu').waitFor().then(() => 'menu'),
    page.getByRole('button', { name: 'Crear mi avatar' }).waitFor().then(() => 'avatar'),
  ])
  if (first === 'avatar') {
    await page.getByRole('button', { name: 'Crear mi avatar' }).click()
    await page.locator('.screen-menu').waitFor()
  }
}

/** Ajustes de prueba en localStorage (se leen al montar la partida). */
const setFlags = (page, flags) =>
  page.evaluate((f) => {
    for (const [k, v] of Object.entries(f)) {
      if (v === null) localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    }
  }, flags)

/** Un nuevo navegador de `ctx` ya con sesión iniciada (el avatar existe tras la primera vez). */
async function newPlayer(browser, opts, email) {
  const ctx = await browser.newContext(opts)
  const page = await ctx.newPage()
  await signIn(page, email)
  return { ctx, page }
}

/**
 * A (desde el menú) reta a B al fútbol sala con «Porteros: Fáciles»; B acepta. Los dos ven el VS
 * y después un canvas en .fs-stage. Devuelve el id de la partida.
 */
async function startMatch(a, b) {
  await go(a, '#/menu')
  await a.locator('.screen-menu').waitFor()
  await a.locator('.screen-menu .person').filter({ has: a.locator('.fp-name, .sticker-name', { hasText: /^bea$/ }) }).click()
  await a.locator('.person-card').getByRole('button', { name: 'Retar a bea' }).click()
  const form = a.locator('.challenge-form')
  await form.waitFor()
  await form.locator('.game-choice', { hasText: 'Fútbol sala' }).click()
  await form.locator('select[name=keeper]').selectOption('facil')
  if ((await form.locator('select[name=keeper]').inputValue()) !== 'facil') throw new Error('«Porteros: Fáciles» no se ha elegido')
  await form.getByRole('button', { name: 'Enviar reto' }).click()
  await a.locator('.challenge-modal .waiting').waitFor()
  await b.locator('.toast').waitFor()
  await b.locator('.toast-accept').click()
  await Promise.all([a.locator('.vs-screen').waitFor(), b.locator('.vs-screen').waitFor()])
  await Promise.all([a.locator('.fs-stage canvas').waitFor({ timeout: 20_000 }), b.locator('.fs-stage canvas').waitFor({ timeout: 20_000 })])
  const m = /#\/match\/([^/?]+)/.exec(new URL(a.url()).hash)
  if (!m) throw new Error('A no está en #/match/<id>: ' + a.url())
  return decodeURIComponent(m[1])
}

const waitTransport = (page, want, timeout) =>
  page.waitForFunction((w) => document.querySelector('.fs-root')?.dataset.transport === w, want, { timeout })
const transportOf = (page) => page.evaluate(() => document.querySelector('.fs-root')?.dataset.transport ?? null)

/** Mundo del juego visto en la página (solo con emuladores), o null. */
const worldOf = (page) =>
  page.evaluate(() => {
    const w = window.__fsView?.world
    return w ? { ball: w.ball, owner: w.owner, host: { x: w.players.host.x, y: w.players.host.y, fx: w.players.host.fx, fy: w.players.host.fy, stealCd: w.players.host.stealCd }, guest: w.players.guest, keeperGuest: w.keepers.guest, pauseMs: w.pauseMs, score: w.score, golden: w.golden } : null
  })

/** Mantiene pulsadas exactamente las teclas de `want`. */
function makeKeys(page) {
  const down = new Set()
  return {
    async set(want) {
      for (const k of [...down]) if (!want.has(k)) { await page.keyboard.up(k); down.delete(k) }
      for (const k of want) if (!down.has(k)) { await page.keyboard.down(k); down.add(k) }
    },
    release: async () => {
      for (const k of [...down]) await page.keyboard.up(k)
      down.clear()
    },
  }
}

/**
 * Teclas de movimiento (del anfitrión) hacia el vector (dx, dy) del MUNDO. El campo se ve en
 * horizontal con la portería propia a la izquierda (src/games/futsal/screen.ts): para el
 * anfitrión, pantalla = (−dy, dx), es decir D = −y (hacia la portería rival), S = +x.
 */
function dirKeys(dx, dy, dead = 12) {
  const s = new Set()
  if (-dy > dead) s.add('KeyD')
  if (-dy < -dead) s.add('KeyA')
  if (dx > dead) s.add('KeyS')
  if (dx < -dead) s.add('KeyW')
  return s
}

const LANE_Y = 420 // y a la que Ana llega antes de subir por su columna
// y a la que empieza a frenar para cargar. El tiro sale a 45°, así que cruza la línea de gol en x ≈ col + y al
// chutar (unas 15 u menos que SHOOT_Y): ~374 con el palo en 390, a unas 60 u del portero. Más cerca de la
// portería el tiro pasaba a 2 u de él y marcar dependía de la suerte.
const SHOOT_Y = 237
/** Alcance del robo entre jugadores (2·PLAYER_R + STEAL_REACH = 74 u en config.ts), con algo de margen. */
const STEAL_DIST = 70
const CHARGE_HOLD_MS = 1000 // carga máxima
const TURN_MS = 130 // giro de 45° con Espacio aún pulsado

/**
 * Ana (anfitrión) intenta marcar hasta que A muestra el resultado (máx. `maxMs`). Devuelve nº de chutes.
 * Corre a por el balón, lo lleva a la esquina opuesta al portero y chuta cargando ~0,6 s.
 */
async function hostPlays(a, maxMs, onShot) {
  const keys = makeKeys(a)
  const end = Date.now() + maxMs
  let shots = 0
  let chargeStart = 0
  let inLane = false
  let side = -1
  let stealing = false
  try {
    while (Date.now() < end) {
      if ((await a.locator('.result-card').count()) > 0) return shots
      const w = await worldOf(a)
      if (!w || w.pauseMs > 0) {
        await keys.release()
        chargeStart = 0
        await sleep(60)
        continue
      }
      const me = w.host
      if (w.owner === 'host') {
        // El portero sigue al balón en x mientras Ana lo lleva, así que un tiro recto a media distancia
        // se para. Ana sube por una columna lateral (x = col; alterna de lado en cada intento) hasta
        // y = SHOOT_Y y, quieta mirando arriba, carga el chute; al soltar gira 45° hacia la portería
        // (pulsando también A/D, con Espacio aún pulsado) y suelta: tiro diagonal con el portero
        // fuera de sitio. Con el teclado solo hay 8 direcciones, de ahí los 45°.
        const col = side < 0 ? 152 : 448
        if (!inLane && Math.abs(me.x - col) < 12 && me.y <= LANE_Y + 10) inLane = true
        let want
        if (!inLane) {
          want = dirKeys(col - me.x, LANE_Y - me.y, 10)
        } else if (me.y > SHOOT_Y && !chargeStart) {
          want = dirKeys(col - me.x, -1000, 12)
        } else {
          chargeStart ||= Date.now()
          const t = Date.now() - chargeStart
          want = new Set(['Space'])
          if (t >= CHARGE_HOLD_MS) {
            // Girar hacia el centro de la portería (+x en el mundo si Ana está en la columna de x
            // pequeña): en pantalla, D (hacia la portería) y S/W (+x/−x).
            want.add('KeyD').add(side < 0 ? 'KeyS' : 'KeyW')
          }
          if (t >= CHARGE_HOLD_MS + TURN_MS) {
            want = new Set()
            chargeStart = 0
            inLane = false
            side = -side
            shots++
            await onShot?.()
          }
        }
        await keys.set(want)
      } else {
        chargeStart = 0
        inLane = false
        const want = dirKeys(w.ball.x - me.x, w.ball.y - me.y)
        // Con el balón en los pies de la rival no basta con correr hacia él: hay que robarlo (Shift).
        // Cuenta la pulsación, no mantenerlo: si ya estaba pulsado, en esta vuelta se suelta.
        stealing = !stealing && w.owner === 'guest' && me.stealCd <= 0 && Math.hypot(w.guest.x - me.x, w.guest.y - me.y) < STEAL_DIST
        if (stealing) want.add('ShiftLeft')
        await keys.set(want)
      }
      await sleep(40)
    }
  } finally {
    await keys.release()
  }
  return shots
}

/** Juega un partido de 8 s (con gol de oro hasta ~40 s) con el transporte `want` y comprueba resultado y estado. */
async function playMatch(a, b, want, shots) {
  const id = await startMatch(a, b)
  await Promise.all([waitTransport(a, want, 15_000), waitTransport(b, want, 15_000)])
  await sleep(300)
  if (shots) {
    await a.screenshot({ path: join(SHOTS, 'futsal-campo-anfitrion.png') })
    await b.screenshot({ path: join(SHOTS, 'futsal-campo-invitado.png') })
  }
  const seenA = new Set()
  const seenB = new Set()
  const sample = async () => {
    seenA.add(await transportOf(a))
    seenB.add(await transportOf(b))
  }
  await sample()
  let shotShot = false
  const nShots = await hostPlays(a, 45_000, async () => {
    await sample()
    if (shots && !shotShot) {
      shotShot = true
      await a.screenshot({ path: join(SHOTS, 'futsal-chute.png') })
    }
  })
  if (seenA.size !== 1 || !seenA.has(want) || seenB.size !== 1 || !seenB.has(want)) {
    throw new Error(`transporte: A ${[...seenA]} · B ${[...seenB]} (se esperaba ${want})`)
  }
  await a.locator('.result-card.is-win').waitFor({ timeout: 15_000 })
  await b.locator('.result-card.is-loss').waitFor({ timeout: 15_000 })
  const ta = (await text(a, '.result-title')).toUpperCase()
  const tb = (await text(b, '.result-title')).toUpperCase()
  if (ta !== '¡HAS GANADO!') throw new Error('título de A: ' + ta)
  if (tb !== 'HAS PERDIDO') throw new Error('título de B: ' + tb)
  for (const p of [a, b]) await expectStatsTable(p, 'Goles')
  // El ELO se aplica al acabar: el delta deja de estar pendiente y sube para A, baja para B.
  for (const [p, sign] of [[a, '+'], [b, '-']]) {
    await p.waitForFunction(() => document.querySelector('.result-player.is-me .result-delta:not(.is-pending)'), null, { timeout: 15_000 })
    const d = (await text(p, '.result-player.is-me .result-delta')).replace('−', '-').trim()
    if (!d.startsWith(sign)) throw new Error(`delta de ELO inesperado: «${d}» (se esperaba ${sign})`)
  }
  if (shots) {
    await a.screenshot({ path: join(SHOTS, 'futsal-resultado-ganador.png') })
    await b.screenshot({ path: join(SHOTS, 'futsal-resultado-perdedor.png') })
  }
  let status = ''
  for (let i = 0; i < 50; i++) {
    status = await matchStatus(id)
    if (status !== 'active') break
    await sleep(200)
  }
  if (status !== 'finished' && status !== 'applied') throw new Error(`la partida ${id} ha quedado '${status}'`)
  return { id, status, shots: nShots }
}

// ------------------------------------------------------------------ recorrido

async function run(browser) {
  const ctxA = await browser.newContext(DESKTOP)
  const ctxB = await browser.newContext(DESKTOP)
  const a = await ctxA.newPage()
  const b = await ctxB.newPage()

  await step('A y B entran; partidos de 8 s (fs-match-ms = 8000)', async () => {
    await signIn(b, BEA)
    await signIn(a, ANA)
    for (const p of [a, b]) await setFlags(p, { 'fs-match-ms': '8000', 'net-force-relay': null })
  })

  await step('Por WebRTC: A reta a B con «Porteros: Fáciles», ambos en el campo (p2p), A marca y gana; ELO y partida finished', async () => {
    const r = await playMatch(a, b, 'p2p', true)
    console.log(`     partida ${r.id}: ${r.status}, ${r.shots} chute(s)`)
  })

  await step('Por relé (net-force-relay = 1): lo mismo con data-transport = relay', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': '1' })
    const r = await playMatch(a, b, 'relay', false)
    console.log(`     partida ${r.id}: ${r.status}, ${r.shots} chute(s)`)
  })

  // El móvil va antes de la desconexión, que reutiliza su partida (una partida sin acabar impide empezar otra).
  let mobile = null
  await step('Móvil (iPhone 13) para B: el pad táctil se ve (botones ≥ 44 px) y mover el joystick mueve a su jugador', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': null })
    await ctxB.close()
    const m = await newPlayer(browser, IPHONE, BEA)
    await setFlags(m.page, { 'fs-match-ms': '60000', 'net-force-relay': null })
    await setFlags(a, { 'fs-match-ms': '60000' })
    await startMatch(a, m.page)
    await Promise.all([waitTransport(a, 'p2p', 15_000), waitTransport(m.page, 'p2p', 15_000)])
    await sleep(1500) // pausa de salida
    const pad = m.page.locator('.ct-touchpad')
    await pad.waitFor({ state: 'visible' })
    for (const sel of ['.ct-btn-action1', '.ct-btn-dribble', '.ct-btn-steal']) {
      const box = await m.page.locator(sel).boundingBox()
      if (!box || box.width < 44 || box.height < 44) throw new Error(`${sel} mide ${box?.width}×${box?.height} (< 44 px)`)
    }
    const stick = await m.page.locator('.ct-stick').boundingBox()
    if (!stick) throw new Error('el joystick no tiene caja')
    const cx = stick.x + stick.width / 2
    const cy = stick.y + stick.height / 2
    const before = (await worldOf(m.page)).guest
    const cdp = await m.ctx.newCDPSession(m.page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', cx, cy)
    for (let k = 1; k <= 6; k++) {
      await touch('touchMove', cx + k * 8, cy)
      await sleep(40)
    }
    await sleep(600)
    await m.page.screenshot({ path: join(SHOTS, 'futsal-movil-joystick.png') })
    const after = (await worldOf(m.page)).guest
    await touch('touchEnd', cx, cy)
    const moved = Math.hypot(after.x - before.x, after.y - before.y)
    if (moved < 30) throw new Error(`el jugador de B no se ha movido (${moved.toFixed(1)} u)`)
    console.log(`     el jugador de B se movió ${moved.toFixed(0)} u con el joystick`)
    mobile = m
  })

  // Se reutiliza la partida del móvil: Bea cierra su pestaña y A, que sigue en el campo, avisa.
  await step('B cierra la pestaña a mitad de partida: A ve «Esperando al rival…» en menos de 5 s', async () => {
    await a.locator('.fs-wait').waitFor({ state: 'hidden' })
    const t0 = Date.now()
    await mobile.page.close()
    await a.locator('.fs-wait').waitFor({ state: 'visible', timeout: 5_000 })
    const s = ((Date.now() - t0) / 1000).toFixed(1)
    if ((await text(a, '.fs-wait')) !== 'Esperando al rival…') throw new Error('texto de espera: ' + (await text(a, '.fs-wait')))
    console.log(`     aviso a los ${s} s`)
    await a.screenshot({ path: join(SHOTS, 'futsal-esperando.png') })
    await mobile.ctx.close()
  })

  await ctxA.close()
}

// --------------------------------------------------------------------- arranque

mkdirSync(SHOTS, { recursive: true })
const vite = startVite()
let browser = null
let failed = false
try {
  await seed()
  await waitForServer(BASE)
  browser = await chromium.launch()
  openBrowser = browser
  await run(browser)
  console.log(`\nTodo bien. Capturas en ${SHOTS}`)
} catch (err) {
  failed = true
  console.error('\n' + (err?.stack ?? err))
  if (!/ready in|Local:/.test(vite.log())) console.error('\nSalida de vite:\n' + vite.log())
} finally {
  await browser?.close()
  vite.kill()
}
process.exit(failed ? 1 : 0)
