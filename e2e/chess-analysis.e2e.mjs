/**
 * Ritmo del ajedrez (Bala 1+1) y análisis con Stockfish real tras la partida,
 * contra los emuladores y `vite dev`. No forma parte de `npm test`:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/chess-analysis.e2e.mjs"
 *
 * Capturas en .superpowers/sdd/2026-12-21-ajedrez-tiempos-analisis/shots/ (fuera de git).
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
const SHOTS = join(ROOT, '.superpowers', 'sdd', '2026-12-21-ajedrez-tiempos-analisis', 'shots')
const PROJECT = 'casadelaossa-multiplayer'
const RTDB_NS = 'casadelaossa-multiplayer-default-rtdb'
const PORT = 5199
const BASE = `http://127.0.0.1:${PORT}/casadelaossa_multiplayer/`

const ANA = 'ana@example.com'
const BEA = 'beto@example.com'
const ADMIN = 'admin@example.com'

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
const IPHONE = { ...devices['iPhone 13'] }

// ---------------------------------------------------------------- utilidades

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

async function http(method, url, body) {
  const res = await fetch(url, { method, headers: OWNER, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
}

/** Vacía los tres emuladores y siembra config/allowlist y su espejo en RTDB. */
async function seed() {
  await http('DELETE', `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`)
  await http('DELETE', `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`)
  const emails = [ANA, BEA, ADMIN]
  const arr = (list) => ({ arrayValue: { values: list.map((e) => ({ stringValue: e })) } })
  await http('PATCH', `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/config/allowlist`, {
    fields: { emails: arr(emails), admins: arr([ADMIN]) },
  })
  const key = (e) => e.replaceAll('.', ',')
  await http('PUT', `http://127.0.0.1:9000/.json?ns=${RTDB_NS}`, {
    allowlist: Object.fromEntries(emails.map((e) => [key(e), true])),
    admins: { [key(ADMIN)]: true },
  })
}

/**
 * El ELO global solo cuenta con 5 partidas o más en un juego. Para que la
 * Clasificación del menú tenga podio tras una sola partida, A y B llegan con
 * 4 partidas de ajedrez previas (2 V, 2 D) a 1200: tras el mate, A queda 1220.
 */
async function seedPreviousGames(uid) {
  const int = (n) => ({ integerValue: String(n) })
  await http(
    'PATCH',
    `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/users/${encodeURIComponent(uid)}?updateMask.fieldPaths=ratings`,
    {
      fields: {
        ratings: { mapValue: { fields: { chess: { mapValue: { fields: { elo: int(1200), games: int(4), wins: int(2), losses: int(2), draws: int(0) } } } } } },
      },
    },
  )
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

/** Al fallar un paso se captura cada página abierta (e2e/shots/fallo-*.png). */
let openBrowser = null
async function failureShots() {
  let i = 0
  for (const ctx of openBrowser?.contexts() ?? []) {
    for (const page of ctx.pages()) await page.screenshot({ path: join(SHOTS, `fallo-${++i}.png`) }).catch(() => {})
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

/** Desbordes horizontales encontrados en móvil (se comprueban en cada captura). */
const overflows = []

/**
 * Captura en e2e/shots/<nombre>.png tras dejar `settle` ms a las entradas
 * animadas; en móvil comprueba además que no hay scroll horizontal.
 */
async function shot(page, name, { mobile = false, settle = 700 } = {}) {
  if (settle) await page.waitForTimeout(settle)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
  if (!mobile) return
  const { sw, iw, culprits } = await page.evaluate(() => {
    const iw = window.innerWidth
    const culprits = []
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.right > iw + 1) culprits.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} (${Math.round(r.right)})`)
    }
    return { sw: document.documentElement.scrollWidth, iw, culprits: culprits.slice(0, 8) }
  })
  if (sw > iw) overflows.push(`${name}: scrollWidth ${sw} > innerWidth ${iw} · ${culprits.join(', ')}`)
}

const text = (page, sel) => page.locator(sel).first().innerText()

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

/** uid de quien ha entrado en la página (sale del enlace de su Perfil en el menú). */
const uidOf = async (page) => decodeURIComponent((await page.locator('.sticker-me').getAttribute('href')).split('/').pop())

const go = (page, hash) => page.evaluate((h) => (location.hash = h), hash)

/** Foto de prueba generada: lienzo 1600×1200 con degradado, en JPEG. */
async function makeJpeg(page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 1600
    c.height = 1200
    const ctx = c.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, 1600, 1200)
    g.addColorStop(0, '#1d4ed8')
    g.addColorStop(0.5, '#f59e0b')
    g.addColorStop(1, '#14532d')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 1600, 1200)
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  })
  return Buffer.from(b64, 'base64')
}

/** A (en Juegos) elige Ajedrez,   elige a `rival` y le reta. */
async function challengeFromGames(page, rival) {
  await page.getByRole('button', { name: 'Ajedrez', exact: true }).click()
  await page.locator('.jc-card .jc-name', { hasText: 'Ajedrez' }).waitFor()
  await page.locator('.jc-rivals').getByRole('button', { name: rival, exact: true }).click()
  await page.locator('.jc-play', { hasText: `Retar a ${rival}` }).click()
  await page.locator('.challenge-modal .waiting').waitFor()
}

/** Espera a ver la cuenta atrás del VS en «3». */
const vsAtThree = (page) =>
  page.waitForFunction(() => document.querySelector('.vs-screen .vs-count')?.textContent === '3', null, { polling: 'raf', timeout: 15_000 })

/** Jugada por clics; espera a que el rival la vea. */
async function move(mover, watcher, from, to, color) {
  await mover.locator(`[data-square=${from}]`).click()
  await mover.locator(`[data-square=${to}]`).click()
  await watcher.locator(`[data-square=${to}] .chess-piece.${color}`).waitFor()
}

// ------------------------------------------------------------------ recorrido

async function run(browser) {
  const ctxA = await browser.newContext(DESKTOP)
  const ctxB = await browser.newContext(DESKTOP)
  const a = await ctxA.newPage()
  const b = await ctxB.newPage()
  let resultHash = ''

  await step('Ana reta a Beto al ajedrez eligiendo «Bala 1+1»; el aviso lo muestra', async () => {
    await signIn(b, BEA)
    await signIn(a, ANA)
    // Desde Juegos → Ajedrez → JUGAR → Retar a beto: el formulario trae el juego fijo y el ritmo.
    await go(a, '#/juegos/chess')
    await a.locator('.jc-card .jc-name', { hasText: 'Ajedrez' }).waitFor()
    await a.locator('.jc-rivals').getByRole('button', { name: 'beto', exact: true }).click()
    await a.locator('.jc-play', { hasText: 'Retar a beto' }).click()
    if ((await a.locator('input[name=challenge-game]').count()) !== 0) throw new Error('el formulario no debería listar juegos')
    const select = a.locator('select[name=time]')
    await select.waitFor()
    const labels = await select.locator('option').allInnerTexts()
    if (!labels.some((l) => l.includes('Bala 1+1'))) throw new Error('opciones de ritmo: ' + labels.join(' | '))
    await select.selectOption('1+1')
    await shot(a, 'escritorio-reto-ritmo', { settle: 300 })
    await a.getByRole('button', { name: 'Enviar reto' }).click()
    await a.locator('.challenge-modal .waiting').waitFor()
    await b.locator('.toast').waitFor()
    const toast = await text(b, '.toast')
    if (!toast.toLowerCase().includes('bala 1+1')) throw new Error('el aviso no dice Bala 1+1: ' + toast)
    await shot(b, 'escritorio-aviso-ritmo')
  })

  await step('VS y partida muestran «Bala 1+1» y el reloj 1:00', async () => {
    await b.locator('.toast-accept').click()
    await Promise.all([
      vsAtThree(a).then(async () => {
        const vs = await text(a, '.vs-screen .vs-option')
        if (!vs.toLowerCase().includes('bala 1+1')) throw new Error('el VS no dice Bala 1+1: ' + vs)
        await shot(a, 'escritorio-vs-ritmo', { settle: 0 })
      }),
      vsAtThree(b),
    ])
    await Promise.all([a.locator('.chess-board').waitFor(), b.locator('.chess-board').waitFor()])
    for (const p of [a, b]) {
      const ctl = await text(p, '.chess-control')
      if (!ctl.toLowerCase().includes('bala 1+1')) throw new Error('.chess-control: ' + ctl)
      const clocks = await p.locator('.chess-clock').allInnerTexts()
      if (!clocks.every((c) => c.trim() === '1:00')) throw new Error('relojes: ' + clocks.join(' | '))
    }
    await shot(a, 'escritorio-partida-bala')
  })

  await step('Mate del pastor con Nf6?? y resultado con «🔍 Analizar partida»', async () => {
    await move(a, b, 'e2', 'e4', 'w')
    await move(b, a, 'e7', 'e5', 'b')
    // Jugada preparada: B deja Cc6 lista en el turno de A y sale sola al llegar Ac4.
    await b.locator('[data-square=b8]').click()
    await b.locator('[data-square=c6]').click()
    const marcadas = [await b.locator('.chess-sq.premove').count(), await a.locator('.chess-sq.premove').count()]
    if (marcadas.join() !== '2,0') throw new Error('casillas preparadas (B, A): ' + marcadas.join())
    if (await a.locator('[data-square=c6] .chess-piece.b').count()) throw new Error('la preparada ha salido antes de tiempo')
    await move(a, b, 'f1', 'c4', 'w')
    await a.locator('[data-square=c6] .chess-piece.b').waitFor()
    await b.locator('[data-square=c6] .chess-piece.b').waitFor()
    if (await b.locator('.chess-sq.premove').count()) throw new Error('la preparada sigue marcada')
    await move(a, b, 'd1', 'h5', 'w')
    await move(b, a, 'g8', 'f6', 'b')
    await a.locator('[data-square=h5]').click()
    await a.locator('[data-square=f7]').click()
    await a.locator('.result-card.is-win').waitFor()
    await b.locator('.result-card.is-loss').waitFor()
    resultHash = new URL(a.url()).hash
    await a.getByRole('link', { name: '🔍 Analizar partida' }).waitFor()
    await shot(a, 'escritorio-resultado-analizar')
  })

  await step('Análisis (Stockfish real): progreso, ?? en Nf6, resumen y navegación ←/→', async () => {
    await a.getByRole('link', { name: '🔍 Analizar partida' }).click()
    await a.waitForURL(/#\/analisis\//)
    await a.locator('.an-status', { hasText: /Analizando… \d+\/\d+/ }).waitFor({ timeout: 20_000 })
    await a.locator('.an-move').first().waitFor({ timeout: 90_000 })
    const nf6 = a.locator('.an-move', { hasText: 'Nf6' })
    await nf6.waitFor()
    const mark = await nf6.locator('.an-mark').innerText()
    if (mark.trim() !== '??') throw new Error('Nf6 debería ser ??, es «' + mark + '»')
    const summary = (await a.locator('.an-summary').allInnerTexts()).join(' | ')
    if (!/Precisión: \d+ %/.test(summary) || !/1 grave/.test(summary)) throw new Error('resumen: ' + summary)
    const nums = await a.locator('.an-num').allInnerTexts()
    if (!nums.some((n) => n.trim() === '1.')) throw new Error('números de jugada: ' + nums.join(','))
    if (!(await a.locator('.an-eval').count())) throw new Error('falta la barra de evaluación')
    // ← / → mueven el tablero: del final (mate) una atrás quita la dama de f7.
    const pieceAt = (sq) => a.locator(`[data-square=${sq}] .chess-piece.b`).count()
    await nf6.click()
    await a.waitForTimeout(300)
    const before = await pieceAt('f6')
    await a.keyboard.press('ArrowLeft')
    await a.waitForTimeout(300)
    const afterLeft = await pieceAt('f6')
    await a.keyboard.press('ArrowRight')
    await a.waitForTimeout(300)
    const afterRight = await pieceAt('f6')
    if (!(before === 1 && afterLeft === 0 && afterRight === 1)) throw new Error(`← → no mueven: f6 ${before}/${afterLeft}/${afterRight}`)
    await a.getByRole('button', { name: 'Jugada anterior' }).click()
    await a.waitForTimeout(200)
    if ((await pieceAt("f6")) !== 0) throw new Error('◀ no retrocede')
    await a.getByRole('button', { name: 'Jugada siguiente' }).click()
    await a.waitForTimeout(200)
    if ((await pieceAt('f6')) !== 1) throw new Error('▶ no avanza')
    await shot(a, 'escritorio-analisis')
  })

  await ctxA.close()

  const mA = await browser.newContext(IPHONE)
  const pa = await mA.newPage()
  await step('iPhone 13: análisis con Nf6?? seleccionado, sin desbordes', async () => {
    await signIn(pa, ANA)
    const analysisHash = resultHash.replace(/^#\/result\//, '#/analisis/')
    await go(pa, analysisHash)
    await pa.locator('.an-move').first().waitFor({ timeout: 90_000 })
    const nf6 = pa.locator('.an-move', { hasText: 'Nf6' })
    await nf6.click()
    await pa.locator('.an-best-arrow').waitFor({ state: 'attached' })
    await shot(pa, 'movil-analisis-nf6', { mobile: true, settle: 800 })
    const cap = await text(pa, '.an-caption')
    if (!/^3… Nf6 \?\? · Mejor: g6$/.test(cap)) throw new Error('pie de jugada: ' + cap)
    // Lista emparejada: cada fila tiene número, blancas y negras (la última puede tener solo blancas).
    const filas = await pa.locator('li.an-row').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('.an-move').length))
    if (!filas.length || filas.slice(0, -1).some((n) => n !== 2)) throw new Error('filas no emparejadas: ' + filas.join(','))
    await shot(pa, 'analisis-final', { mobile: true, settle: 300 })
    await pa.locator('.an-moves').scrollIntoViewIfNeeded()
    await shot(pa, 'movil-analisis-lista', { mobile: true, settle: 300 })
    if (overflows.length) throw new Error('desbordes:\n  ' + overflows.join('\n  '))
    // Recargar en #/analisis/<id> no devuelve al menú.
    await pa.reload()
    await pa.locator('.an-move').first().waitFor({ timeout: 90_000 })
  })

  await step('iPhone 13: reto desde Juegos → Ajedrez con el ritmo (juego fijo)', async () => {
    await go(pa, '#/juegos/chess')
    await pa.locator('.jc-card .jc-name', { hasText: 'Ajedrez' }).waitFor()
    await pa.locator('.jc-rivals').getByRole('button', { name: 'beto', exact: true }).click()
    await pa.locator('.jc-play', { hasText: 'Retar a beto' }).click()
    await pa.locator('select[name=time]').waitFor()
    await shot(pa, 'reto-desde-juegos', { mobile: true, settle: 400 })
    await pa.getByRole('button', { name: 'Cancelar' }).click()
  })
  await ctxB.close()
  await mA.close()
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
