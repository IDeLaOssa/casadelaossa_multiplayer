/**
 * Recorrido completo de la interfaz «Estadio» contra los emuladores y `vite dev`.
 * No forma parte de `npm test`. Se lanza a mano:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/estadio.e2e.mjs"
 *
 * Arranca su propio `vite dev` (con VITE_USE_EMULATORS=true), vacía los
 * emuladores, siembra la lista blanca y entra con correos ficticios mediante
 * el formulario de prueba de la portada. Las capturas quedan en e2e/shots/
 * (fuera de git): escritorio 1280×800 e iPhone 13, a deviceScaleFactor 2.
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
const ADMIN = 'admin@example.com'

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
const IPHONE = { ...devices['iPhone 13'], deviceScaleFactor: 2 }

// ---------------------------------------------------------------- utilidades

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

async function http(method, url, body) {
  const res = await fetch(url, { method, headers: OWNER, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
}

const DOCS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`

/** Lee de un emulador saltándose las reglas. */
async function read(url) {
  const res = await fetch(url, { headers: OWNER })
  if (!res.ok) throw new Error(`GET ${url} → ${res.status} ${await res.text()}`)
  return res.json()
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
const uidOf = async (page) => decodeURIComponent((await page.locator('.person-me').getAttribute('href')).split('/').pop())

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
  // El ajedrez pregunta el ritmo: se deja el de siempre (5+3).
  await page.getByRole('button', { name: 'Enviar reto' }).click()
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

/** En cada entrenamiento se actúa y se comprueba que el juego responde. */
/** Cuánto se mantiene «Tirar» para soltar en verde (SHOT_IDEAL_MS del baloncesto). */
const SHOT_HOLD_MS = 620
const advance = {
  async futsal(page) {
    if (await page.locator('.ct-btn-steal').count()) throw new Error('hay «Robar» entrenando al fútbol sala')
    await page.waitForFunction(() => window.__fsView?.world.owner === 'host')
    const from = await page.evaluate(() => window.__fsView.world.ball)
    await page.keyboard.down('Space')
    await page.waitForTimeout(500)
    await page.keyboard.up('Space')
    await page.waitForFunction((b) => Math.hypot(window.__fsView.world.ball.x - b.x, window.__fsView.world.ball.y - b.y) > 100, from)
    // Y vuelve a los pies.
    await page.waitForFunction(() => window.__fsView.world.owner === 'host', null, { timeout: 10_000 })
  },
  async basketball(page) {
    if (await page.locator('.ct-btn-steal').count()) throw new Error('hay «Robar» entrenando al baloncesto')
    const scored = () => page.evaluate(() => /Mejor [1-9]/.test(document.querySelector('.bc-clock')?.textContent ?? ''))
    // El pulso del robot no es exacto: varios tiros con distintos tiempos hasta que entra uno.
    for (let i = 0; i < 12 && !(await scored()); i++) {
      await page.waitForFunction(() => window.__bcView?.world.owner === 'host' && !window.__bcView.world.shot)
      await page.keyboard.down('Space')
      await page.waitForTimeout(SHOT_HOLD_MS + [0, -40, 40][i % 3])
      await page.keyboard.up('Space')
      await page.waitForTimeout(2500)
    }
    if (!(await scored())) throw new Error('doce tiros y la racha no se ha movido')
  },
  async racing(page) {
    // Hasta el primer fotograma no hay coche que leer.
    await page.waitForFunction(() => window.__rcView?.me.car)
    const from = await page.evaluate(() => window.__rcView.me.car)
    await page.keyboard.down('ArrowUp')
    await page.waitForFunction(() => !['', '0:00.0'].includes(document.querySelector('.rc-time')?.textContent ?? ''), null, { timeout: 15_000 })
    await page.waitForFunction((c) => Math.hypot(window.__rcView.me.car.x - c.x, window.__rcView.me.car.y - c.y) > 50, from)
    await page.keyboard.up('ArrowUp')
  },
  async airhockey(page) {
    const board = () => page.locator('.ah-board').innerText()
    const before = await board()
    const box = await page.locator('.ah-stage').boundingBox()
    const at = (x, y) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 })
    // Golpea el disco hacia arriba y se aparta a una esquina: alguien acaba marcando.
    for (let i = 0; i < 8 && (await board()) === before; i++) {
      await at(0.5, 0.9)
      await page.waitForTimeout(150)
      await at(0.5, 0.52)
      await at(0.08, 0.95)
      await page.waitForTimeout(3000)
    }
    if ((await board()) === before) throw new Error('el marcador no se ha movido: ' + before)
  },
}

// ------------------------------------------------------------------ recorrido

async function run(browser) {
  let resultHash = ''
  let resultElo = '1220'

  // 1. Foto del menú desde Admin.
  await step('El admin sube una foto generada y el menú la muestra', async () => {
    const ctx = await browser.newContext(DESKTOP)
    const page = await ctx.newPage()
    await signIn(page, ADMIN)
    await go(page, '#/admin')
    await page.locator('#menu-photo-file').setInputFiles({ name: 'grupo.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg(page) })
    await page.locator('.form-status', { hasText: 'Foto guardada.' }).waitFor()
    await go(page, '#/menu')
    await page.locator('.album-photo:not([hidden]) img').waitFor()
    await ctx.close()
  })

  const ctxA = await browser.newContext(DESKTOP)
  const ctxB = await browser.newContext(DESKTOP)
  const a = await ctxA.newPage()
  const b = await ctxB.newPage()

  // 2. A reta a B desde Juegos.
  await step('A: Grupo → Jugar → Ajedrez → JUGAR → reta a B', async () => {
    await signIn(b, BEA)
    await signIn(a, ANA)
    await seedPreviousGames(await uidOf(a))
    await seedPreviousGames(await uidOf(b))
    await a.locator('.album-photo:not([hidden]) img').waitFor()
    await a.locator('.section-nav [data-section=jugar]').click()
    await a.locator('.screen-games').waitFor()
    await a.getByRole('button', { name: 'Ajedrez', exact: true }).click()
    await a.locator('.jc-card .jc-name', { hasText: 'Ajedrez' }).waitFor()
    await a.locator('.jc-card .jc-figs').waitFor()
    await shot(a, 'escritorio-juegos')
    await challengeFromGames(a, 'bea')
  })

  // 3. B acepta y los dos ven el VS.
  await step('B acepta el aviso; los dos ven el VS en «3» y después el tablero', async () => {
    await b.locator('.toast').waitFor()
    await shot(b, 'escritorio-aviso')
    await b.locator('.toast-accept').click()
    await Promise.all([vsAtThree(a).then(() => shot(a, 'escritorio-vs', { settle: 0 })), vsAtThree(b)])
    await Promise.all([a.locator('.chess-board').waitFor(), b.locator('.chess-board').waitFor()])
    await shot(a, 'escritorio-partida')
  })

  // 4. Mate rápido. A juega con blancas (el retador es players[0]), así que el
  //    mate del loco (que ganan las negras) no sirve: se usa el mate del pastor.
  await step('Mate del pastor: A ve «¡HAS GANADO!» con 1220 y B «HAS PERDIDO»', async () => {
    await move(a, b, 'e2', 'e4', 'w')
    await move(b, a, 'e7', 'e5', 'b')
    await move(a, b, 'f1', 'c4', 'w')
    await move(b, a, 'b8', 'c6', 'b')
    await move(a, b, 'd1', 'h5', 'w')
    await move(b, a, 'g8', 'f6', 'b')
    await a.locator('[data-square=h5]').click()
    await a.locator('[data-square=f7]').click()
    await a.locator('.result-card.is-win').waitFor()
    await b.locator('.result-card.is-loss').waitFor()
    const ta = (await text(a, '.result-title')).toUpperCase()
    const tb = (await text(b, '.result-title')).toUpperCase()
    if (ta !== '¡HAS GANADO!') throw new Error('título de A: ' + ta)
    if (tb !== 'HAS PERDIDO') throw new Error('título de B: ' + tb)
    await a.waitForFunction(() => document.querySelector('.result-player.is-me .result-elo-num')?.textContent === '1220', null, { timeout: 10_000 })
    resultHash = new URL(a.url()).hash
    await shot(a, 'escritorio-resultado')
    await shot(b, 'escritorio-resultado-derrota')
  })

  // 5. Últimos partidos y clasificación del menú (en escritorio ya no hay rótulo).
  await step('Menú: «Últimos partidos» cuenta la victoria y A lleva el brazalete por ser n.º 1', async () => {
    await go(b, '#/menu')
    await go(a, '#/menu')
    await a.locator('.gm-list li', { hasText: 'ana ganó a bea' }).first().waitFor()
    await a.locator('.person-me .fp-tag', { hasText: '1220' }).waitFor()
    await a.locator('.person-me .badge-captain').waitFor()
    if (await a.locator('.screen-menu .ticker:visible').count()) throw new Error('en escritorio no debe haber rótulo')
    await a.locator('.elo-chip', { hasText: 'ANA · 1220' }).waitFor()
    await shot(a, 'escritorio-menu')
  })

  // 6. Amigos, Clasificación y Perfil.
  await step('Amigos: B «Conectado · libre»; Clasificación con podio; Perfil con la partida', async () => {
    await go(a, '#/amigos')
    await a.locator('.am-card', { hasText: 'bea' }).locator('.am-state', { hasText: 'Conectado · libre' }).waitFor()
    await shot(a, 'escritorio-amigos')
    await go(a, '#/rankings')
    await a.locator('.rk-podium:not([hidden]) > *').first().waitFor()
    await a.waitForTimeout(600) // subida del podio (más los 700 ms de la captura)
    await shot(a, 'escritorio-clasificacion')
    await go(a, '#/menu')
    await a.locator('.section-nav [data-section=cromo]').click()
    await a.locator('.pf-history-body', { hasText: 'bea' }).waitFor()
    await shot(a, 'escritorio-perfil', { settle: 1600 })
  })

  // 7. Cambiar el avatar ya creado.
  await step('A cambia su avatar desde Mi cromo, B lo ve y tras recargar sigue', async () => {
    const number = (page) => page.locator('.screen-profile .al-top .al-note', { hasText: 'N.º 77' }).waitFor()
    await a.locator('.pf-edit').click()
    await a.locator('.screen-avatar .tile', { hasText: 'Nico' }).click()
    await a.locator('#av-number').fill('77')
    await shot(a, 'escritorio-avatar')
    await a.getByRole('button', { name: 'Guardar cambios' }).click()
    await number(a)
    await go(b, new URL(a.url()).hash)
    await number(b)
    await a.reload()
    await number(a)
  })

  await step('Campo: tocar a alguien libre abre su ficha con el historial, se reta desde ella y quien juega sale «Jugando»', async () => {
    await go(b, '#/menu')
    await go(a, '#/menu')
    await a.locator('.squad .person.is-free').filter({ has: a.locator('.fp-name, .sticker-name', { hasText: /^bea$/ }) }).click()
    const card = a.locator('.person-card')
    await card.locator('.pc-duel', { hasText: 'Le ganas 1 a 0' }).waitFor()
    await shot(a, 'escritorio-ficha')
    await a.keyboard.press('Escape')
    await card.waitFor({ state: 'detached' })
    await a.locator('.squad .person').filter({ has: a.locator('.fp-name, .sticker-name', { hasText: /^bea$/ }) }).click()
    await card.getByRole('button', { name: 'Retar a bea' }).click()
    const form = a.locator('.challenge-form')
    await form.locator('.game-choice', { hasText: 'Ajedrez' }).click()
    await form.getByRole('button', { name: 'Enviar reto' }).click()
    await b.locator('.toast-accept').click()
    await Promise.all([a.locator('.chess-board').waitFor(), b.locator('.chess-board').waitFor()])
    // Una tercera persona, con las reglas reales, ve a la pareja en el campo.
    const ctx = await browser.newContext(DESKTOP)
    const third = await ctx.newPage()
    await signIn(third, ADMIN)
    await third.locator('.squad-pair-sign', { hasText: 'Jugando' }).waitFor()
    if ((await third.locator('.squad .person.is-playing').count()) !== 2) throw new Error('la pareja no son dos')
    await shot(third, 'escritorio-campo-jugando')
    await b.getByRole('button', { name: 'Rendirse' }).click()
    await b.getByRole('button', { name: 'Sí, rendirme' }).click()
    await Promise.all([a.locator('.screen-result').waitFor(), b.locator('.screen-result').waitFor()])
    await third.locator('.squad-pair').waitFor({ state: 'detached' })
    // La pantalla de resultado solo enseña el ELO de la última partida: el móvil mira esta.
    const mine = await a.locator('.screen-result').evaluate(() => location.hash)
    await a.waitForTimeout(1500) // fin del conteo del ELO
    resultElo = await a.locator('.result-player.is-me .result-elo-num').innerText()
    if (!(Number(resultElo) > 1220)) throw new Error('ELO de A tras ganar otra vez: ' + resultElo)
    resultHash = mine
    await ctx.close()
  })

  await ctxA.close()
  await ctxB.close()

  // 8. Móvil (iPhone 13): cada pantalla sin desbordes, y la recarga a mitad de partida.
  const mA = await browser.newContext(IPHONE)
  const mB = await browser.newContext(IPHONE)
  const pa = await mA.newPage()
  const pb = await mB.newPage()

  await step('iPhone 13: portada, menú, juegos, amigos, clasificación, perfil y resultado sin desbordes', async () => {
    await pa.goto(BASE + '#/menu')
    await pa.locator('.dev-sign-in').waitFor()
    await shot(pa, 'movil-portada', { mobile: true })
    await signIn(pb, BEA)
    await signIn(pa, ANA)
    await pa.locator('.ticker:not([hidden]) .ticker-item', { hasText: 'GANA A' }).first().waitFor()
    await shot(pa, 'movil-menu', { mobile: true })
    // La ficha sale como hoja inferior, por encima de la barra de secciones.
    await pa.locator('.album-page .person').filter({ has: pa.locator('.fp-name, .sticker-name', { hasText: /^bea$/ }) }).click()
    const sheet = pa.locator('.person-card.is-sheet')
    await sheet.locator('.pc-duel', { hasText: 'Le ganas' }).waitFor()
    await shot(pa, 'movil-ficha', { mobile: true })
    const [card, nav] = await Promise.all([sheet.boundingBox(), pa.locator('.section-nav').boundingBox()])
    if (card.y + card.height > nav.y + 1) throw new Error('la ficha queda tapada por la barra de secciones')
    await sheet.getByRole('button', { name: 'Cerrar la ficha' }).click()
    await sheet.waitFor({ state: 'detached' })
    await go(pa, '#/juegos/chess')
    await pa.locator('.jc-card .jc-figs').waitFor()
    await shot(pa, 'movil-juegos', { mobile: true })
    await go(pa, '#/avatar')
    await pa.locator('.avatar-save').waitFor()
    await shot(pa, 'movil-avatar', { mobile: true })
    await go(pa, '#/amigos')
    await pa.locator('.am-card').first().waitFor()
    await shot(pa, 'movil-amigos', { mobile: true })
    await go(pa, '#/rankings')
    await pa.locator('.rk-podium:not([hidden]) > *').first().waitFor()
    await pa.waitForTimeout(600)
    await shot(pa, 'movil-clasificacion', { mobile: true })
    await go(pa, '#/menu')
    await pa.locator('.section-nav [data-section=cromo]').click()
    await pa.locator('.pf-history-body', { hasText: 'bea' }).waitFor()
    await shot(pa, 'movil-perfil', { mobile: true, settle: 1600 })
    await go(pa, resultHash)
    await pa.waitForFunction((elo) => document.querySelector('.result-player.is-me .result-elo-num')?.textContent === elo, resultElo, { timeout: 10_000 })
    await shot(pa, 'movil-resultado', { mobile: true })
  })

  await step('iPhone 13: entrenar en los cuatro juegos; el juego avanza y no toca partidas, ELO ni «libre»', async () => {
    await go(pa, '#/menu')
    await pa.locator('.screen-menu').waitFor()
    const uids = [await uidOf(pa), await uidOf(pb)]
    const snapshot = async () => ({
      matches: ((await read(`${DOCS}/matches?pageSize=300`)).documents ?? []).map((d) => d.name).sort(),
      ratings: await Promise.all(uids.map(async (u) => (await read(`${DOCS}/users/${u}`)).fields.ratings)),
      states: await Promise.all(uids.map((u) => read(`http://127.0.0.1:9000/status/${u}/state.json?ns=${RTDB_NS}`))),
    })
    const before = await snapshot()
    if (before.states.join() !== 'online,online') throw new Error('no empiezan libres: ' + before.states)
    for (const [name, id] of [['Fútbol sala', 'futsal'], ['Baloncesto', 'basketball'], ['Carreras', 'racing'], ['Air hockey', 'airhockey']]) {
      await go(pa, '#/juegos')
      await pa.locator('.screen-games').waitFor()
      await pa.getByRole('button', { name, exact: true }).click()
      await pa.locator('.jc-card .jc-name', { hasText: name }).waitFor()
      // En móvil, «Retar» y «Entrenar» comparten fila.
      const [play, train] = await Promise.all([pa.locator('.jc-play').boundingBox(), pa.locator('.jc-train').boundingBox()])
      if (Math.abs(play.y - train.y) > 2 || train.x < play.x + play.width) throw new Error(`${name}: los botones no van en fila`)
      await pa.getByRole('button', { name: 'Entrenar' }).click()
      if (id === 'racing') await pa.locator('.pr-circuit').first().click()
      await pa.locator('.screen-practice .match-stage canvas').first().waitFor()
      await advance[id](pa)
      const state = await read(`http://127.0.0.1:9000/status/${uids[0]}/state.json?ns=${RTDB_NS}`)
      if (state !== 'online') throw new Error(`${name}: entrenando aparece como «${state}»`)
      await shot(pa, `movil-entrenar-${id}`, { mobile: true })
      await pa.getByRole('button', { name: 'Menú del entrenamiento' }).click()
      await pa.getByRole('button', { name: 'Salir del entrenamiento' }).click()
      await pa.locator('.screen-games').waitFor()
      if (await pa.locator('.screen-practice').count()) throw new Error(`${name}: sigue el entrenamiento`)
    }
    const after = await snapshot()
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`entrenar ha cambiado algo:\n${JSON.stringify(before)}\n${JSON.stringify(after)}`)
  })

  let chessHash = ''

  await step('iPhone 13: nuevo reto, aviso y VS sin desbordes', async () => {
    await go(pa, '#/juegos')
    await pa.locator('.screen-games').waitFor()
    await challengeFromGames(pa, 'bea')
    await pb.locator('.toast').waitFor()
    await shot(pb, 'movil-aviso', { mobile: true })
    await pb.locator('.toast-accept').click()
    await Promise.all([vsAtThree(pa).then(() => shot(pa, 'movil-vs', { mobile: true, settle: 0 })), vsAtThree(pb)])
    await Promise.all([pa.locator('.chess-board').waitFor(), pb.locator('.chess-board').waitFor()])
    await shot(pa, 'movil-partida', { mobile: true })
    chessHash = new URL(pa.url()).hash
  })

  await step('Recargar A a mitad de la partida no vuelve a enseñar el VS', async () => {
    await pa.addInitScript(() => {
      window.__vsVisto = false
      new MutationObserver(() => {
        if (document.querySelector('.vs-screen')) window.__vsVisto = true
      }).observe(document, { childList: true, subtree: true })
    })
    await pa.reload()
    await pa.locator('.chess-board').waitFor()
    await pa.waitForTimeout(1500)
    if (await pa.evaluate(() => window.__vsVisto)) throw new Error('el VS ha vuelto a salir tras recargar')
    if (await pa.locator('.vs-screen').count()) throw new Error('hay un .vs-screen tras recargar')
  })

  await step('A, con la partida a medias, puede entrenar; se rinde y vuelven a estar libres', async () => {
    await go(pa, '#/juegos/futsal')
    await pa.locator('.jc-card .jc-name', { hasText: 'Fútbol sala' }).waitFor()
    if (!(await pa.getByRole('button', { name: 'Entrenar' }).isEnabled())) throw new Error('«Entrenar» desactivado con partida a medias')
    await go(pa, chessHash)
    await pa.getByRole('button', { name: 'Rendirse' }).click()
    await pa.getByRole('button', { name: 'Sí, rendirme' }).click()
    await Promise.all([pa.locator('.screen-result').waitFor(), pb.locator('.screen-result').waitFor()])
  })

  await step('iPhone 13: A reta a B mientras B entrena; el aviso se ve encima, B acepta y los dos juegan', async () => {
    await go(pb, '#/entrenar/futsal')
    await pb.locator('.screen-practice .match-stage canvas').waitFor()
    await go(pa, '#/juegos')
    await pa.locator('.screen-games').waitFor()
    await challengeFromGames(pa, 'bea')
    const accept = pb.locator('.toast-accept')
    await accept.waitFor()
    await shot(pb, 'movil-entrenar-aviso', { mobile: true })
    // Encima del campo y de los mandos: en el centro del botón está el propio botón.
    const onTop = await accept.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    })
    if (!onTop) throw new Error('el aviso del reto queda tapado por el entrenamiento')
    await accept.click()
    await Promise.all([vsAtThree(pa), vsAtThree(pb)])
    await Promise.all([pa.locator('.chess-board').waitFor(), pb.locator('.chess-board').waitFor()])
    const left = await pb.evaluate(() => ({
      boards: document.querySelectorAll('.chess-board').length,
      practice: document.querySelectorAll('.screen-practice, .match-stage canvas, [aria-label="Menú del entrenamiento"]').length,
    }))
    if (left.boards !== 1 || left.practice !== 0) throw new Error('restos del entrenamiento: ' + JSON.stringify(left))
    await shot(pb, 'movil-entrenar-partida', { mobile: true })
  })

  await mA.close()
  await mB.close()

  await step('En móvil nada desborda en horizontal (scrollWidth ≤ innerWidth)', async () => {
    if (overflows.length) throw new Error('desbordes:\n  ' + overflows.join('\n  '))
  })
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
