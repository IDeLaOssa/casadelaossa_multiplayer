/**
 * Air hockey entre dos navegadores, contra los emuladores y `vite dev`.
 * No forma parte de `npm test`. Se lanza a mano:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/airhockey.e2e.mjs"
 *
 * Mismo andamiaje que e2e/estadio.e2e.mjs: arranca su propio `vite dev` (con
 * VITE_USE_EMULATORS=true), vacía los emuladores, siembra la lista blanca y
 * entra con correos ficticios. En modo emuladores la partida se juega a 1 gol
 * (`localStorage['ah-win-goals']`), el transporte en uso se lee en
 * `.ah-root[data-transport]` y `localStorage['net-force-relay']` desactiva WebRTC.
 * Capturas en e2e/shots/ (fuera de git), escritorio 1280×800 a deviceScaleFactor 2.
 * A ese tamaño la mesa se dibuja en horizontal (girada, con la portería propia a la
 * izquierda): `toScreen` y `puckOf` deshacen el giro, y siguen valiendo en vertical.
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
const { chromium } = loadPlaywright()

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = join(ROOT, 'e2e', 'shots')
const PROJECT = 'casadelaossa-multiplayer'
const RTDB_NS = 'casadelaossa-multiplayer-default-rtdb'
const PORT = 5199
const BASE = `http://127.0.0.1:${PORT}/casadelaossa_multiplayer/`

const ANA = 'ana@example.com'
const BEA = 'bea@example.com'

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }

// Mesa (src/games/airhockey/config.ts). El anfitrión defiende la portería de abajo.
const TABLE_W = 500
const TABLE_H = 900
const MID = TABLE_H / 2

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

/** Al fallar un paso se captura cada página abierta (e2e/shots/fallo-ah-*.png). */
let openBrowser = null
async function failureShots() {
  let i = 0
  for (const ctx of openBrowser?.contexts() ?? []) {
    for (const page of ctx.pages()) await page.screenshot({ path: join(SHOTS, `fallo-ah-${++i}.png`) }).catch(() => {})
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

/**
 * A (en Juegos) elige Air hockey,   reta a B; B acepta. Los dos
 * ven el VS y después un canvas en .ah-stage. Devuelve el id de la partida.
 */
async function startMatch(a, b) {
  await go(a, '#/juegos')
  await a.locator('.screen-games').waitFor()
  await a.getByRole('button', { name: 'Air hockey', exact: true }).click()
  await a.locator('.jc-card .jc-name', { hasText: 'Air hockey' }).waitFor()
  await a.locator('.jc-rivals').getByRole('button', { name: 'bea', exact: true }).click()
  await a.locator('.jc-play', { hasText: 'Retar a bea' }).click()
  await a.locator('.challenge-modal .waiting').waitFor()
  await b.locator('.toast').waitFor()
  await b.locator('.toast-accept').click()
  await Promise.all([a.locator('.vs-screen').waitFor(), b.locator('.vs-screen').waitFor()])
  await Promise.all([a.locator('.ah-stage canvas').waitFor({ timeout: 20_000 }), b.locator('.ah-stage canvas').waitFor({ timeout: 20_000 })])
  const m = /#\/match\/([^/?]+)/.exec(new URL(a.url()).hash)
  if (!m) throw new Error('A no está en #/match/<id>: ' + a.url())
  return decodeURIComponent(m[1])
}

/** Espera a que `.ah-root[data-transport]` valga `want` en la página. */
const waitTransport = (page, want, timeout) =>
  page.waitForFunction((w) => document.querySelector('.ah-root')?.dataset.transport === w, want, { timeout })

const transportOf = (page) => page.evaluate(() => document.querySelector('.ah-root')?.dataset.transport ?? null)

const canvasRect = (page) =>
  page.evaluate(() => {
    const r = document.querySelector('.ah-stage canvas').getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })

/** Punto del mundo → px de la ventana, para el lado que mira la página (el invitado ve la mesa girada). */
function toScreen(rect, side, p) {
  const x = side === 'guest' ? TABLE_W - p.x : p.x
  const y = side === 'guest' ? TABLE_H - p.y : p.y
  // En horizontal, además, 90°: la portería de abajo queda a la izquierda.
  const v = rect.width > rect.height ? { x: (TABLE_H - y) / TABLE_H, y: x / TABLE_W } : { x: x / TABLE_W, y: y / TABLE_H }
  return { x: rect.left + v.x * rect.width, y: rect.top + v.y * rect.height }
}

/** Lleva el puntero de la página al punto del mundo `p`. */
async function aim(page, side, p, steps = 1) {
  const s = toScreen(await canvasRect(page), side, p)
  await page.mouse.move(s.x, s.y, { steps })
}

/**
 * Posición del disco en el mundo vista en la mesa del anfitrión (sin girar):
 * centro de los píxeles grises oscuros del disco (el dibujo o la versión sencilla), leídos de una
 * captura del lienzo. null si no se ve.
 */
async function puckOf(host) {
  const rect = await canvasRect(host)
  const png = await host.screenshot({ clip: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } })
  const c = await host.evaluate(async (b64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const cv = document.createElement('canvas')
    cv.width = img.width
    cv.height = img.height
    const ctx = cv.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, cv.width, cv.height)
    // Fuera de las bandas (16 u de las 900 de alto, con margen): ahí están las bocas negras de las porterías.
    // Las porterías están en los extremos del lado largo.
    const land = cv.width > cv.height
    const long = land ? cv.width : cv.height
    const from = Math.ceil(long * (20 / 900))
    const to = Math.floor(long * (880 / 900))
    // Gris oscuro tirando a azul (la banda es verde), con otros iguales a 6 u por los cuatro lados: así no
    // cuentan los contornos finos de los mazos.
    const dark = (x, y) => {
      const i = (y * cv.width + x) * 4
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      return Math.max(r, g, b) < 150 && Math.max(r, g, b) - Math.min(r, g, b) < 45 && b >= g
    }
    const d = Math.round(long * (6 / 900))
    let sx = 0
    let sy = 0
    let n = 0
    for (let y = land ? 0 : from; y < (land ? cv.height : to); y += 2) {
      for (let x = land ? from : 0; x < (land ? to : cv.width); x += 2) {
        if (y < d || y >= cv.height - d) continue
        if (dark(x, y) && dark(x - d, y) && dark(x + d, y) && dark(x, y - d) && dark(x, y + d)) {
          sx += x
          sy += y
          n++
        }
      }
    }
    return n < 15 ? null : { fx: sx / n / cv.width, fy: sy / n / cv.height }
  }, png.toString('base64'))
  if (!c) return null
  // En horizontal se deshace el giro de la mesa del anfitrión.
  return rect.width > rect.height ? { x: c.fy * TABLE_W, y: TABLE_H - c.fx * TABLE_H } : { x: c.fx * TABLE_W, y: c.fy * TABLE_H }
}

const clampHost = (p) => ({ x: Math.min(TABLE_W - 34, Math.max(34, p.x)), y: Math.min(TABLE_H - 34, Math.max(MID + 34, p.y)) })

/**
 * Gol del anfitrión: busca el disco en su mesa y lo golpea hacia la portería
 * de arriba; reintenta hasta que el marcador de B cambia (máx. 20 s). Si el
 * disco se queda parado en la mitad del invitado, B lo devuelve despacio.
 */
async function hostScores(a, b, onTry) {
  // Con el gol final B puede pasar a la pantalla de resultado antes de que se mire su marcador.
  const scored = async () => {
    if ((await b.locator('.result-card').count()) > 0) return true
    const board = b.locator('.ah-score .ah-board')
    if ((await board.count()) === 0) return false
    return (await board.first().innerText({ timeout: 1000 }).catch(() => '0 – 0')).replace(/\s+/g, ' ') === '0 – 1' // B lo ve como «suyos – del rival»
  }
  const end = Date.now() + 20_000
  let last = null
  let still = 0
  let tries = 0
  while (Date.now() < end) {
    if (await scored()) return tries
    const p = await puckOf(a)
    if (!p) {
      await sleep(200)
      continue
    }
    still = last && Math.hypot(p.x - last.x, p.y - last.y) < 3 ? still + 1 : 0
    last = p
    if (p.y < MID - 20) {
      // En la mitad del invitado: si se para, B lo empuja hacia abajo con calma y se aparta.
      if (still >= 3) {
        await aim(b, 'guest', { x: p.x, y: Math.max(40, p.y - 70) })
        await sleep(300)
        for (let k = 1; k <= 12; k++) {
          await aim(b, 'guest', { x: p.x, y: Math.min(MID - 34, p.y - 70 + k * 10) })
          await sleep(30)
        }
        await aim(b, 'guest', { x: p.x < TABLE_W / 2 ? TABLE_W - 40 : 40, y: 60 }, 5)
        still = 0
      }
      await sleep(150)
      continue
    }
    // Disco a su alcance: atrás del disco, en la línea disco → centro de la portería, y golpe.
    tries++
    await onTry()
    const dx = TABLE_W / 2 - p.x
    const dy = 0 - p.y
    const len = Math.hypot(dx, dy)
    const ux = dx / len
    const uy = dy / len
    const back = clampHost({ x: p.x - ux * 110, y: p.y - uy * 110 })
    // Bajar primero por fuera del disco para no tocarlo al colocarse.
    const side = p.x < TABLE_W / 2 ? 1 : -1
    await aim(a, 'host', clampHost({ x: p.x + side * 90, y: TABLE_H - 40 }))
    await sleep(250)
    await aim(a, 'host', clampHost({ x: back.x, y: TABLE_H - 40 }))
    await sleep(200)
    await aim(a, 'host', back)
    await sleep(250)
    await aim(a, 'host', clampHost({ x: p.x + ux * 120, y: p.y + uy * 120 }))
    await sleep(700)
  }
  if (await scored()) return tries
  throw new Error('el anfitrión no ha marcado en 20 s')
}

/** Juega una partida a 1 gol con el transporte `want` y comprueba resultado y estado. */
async function playToOneGoal(a, b, want, shots) {
  const id = await startMatch(a, b)
  const orient = await a.locator('.ah-root').getAttribute('data-orient')
  if (orient !== 'landscape') throw new Error(`a 1280×800 la mesa debería ir en horizontal (data-orient=${orient})`)
  if (want === 'p2p') {
    await Promise.all([waitTransport(a, 'p2p', 15_000), waitTransport(b, 'p2p', 15_000)])
  } else {
    await Promise.all([waitTransport(a, 'relay', 10_000), waitTransport(b, 'relay', 10_000)])
  }
  // B aparta su mazo a la esquina derecha de su mitad para dejar libre el tiro.
  await aim(b, 'guest', { x: TABLE_W - 40, y: 60 })
  await aim(a, 'host', { x: TABLE_W / 2, y: TABLE_H - 60 })
  await sleep(1200) // pausa de salida
  if (shots) {
    await a.screenshot({ path: join(SHOTS, 'airhockey-mesa-anfitrion.png') })
    await b.screenshot({ path: join(SHOTS, 'airhockey-mesa-invitado.png') })
  }
  // Transporte visto en cada lado antes de cada golpe (tras el gol final el canal se cierra).
  const seenA = new Set()
  const seenB = new Set()
  const sample = async () => {
    seenA.add(await transportOf(a))
    seenB.add(await transportOf(b))
  }
  await sample()
  const tries = await hostScores(a, b, sample)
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
  let status = ''
  for (let i = 0; i < 50; i++) {
    status = await matchStatus(id)
    if (status !== 'active') break
    await sleep(200)
  }
  // 'applied' es 'finished' con el ELO ya aplicado.
  if (status !== 'finished' && status !== 'applied') throw new Error(`la partida ${id} ha quedado '${status}'`)
  return { id, status, tries }
}

// ------------------------------------------------------------------ recorrido

async function run(browser) {
  const ctxA = await browser.newContext(DESKTOP)
  const ctxB = await browser.newContext(DESKTOP)
  const a = await ctxA.newPage()
  let b = await ctxB.newPage()

  await step('A y B entran; partidas a 1 gol (ah-win-goals = 1)', async () => {
    await signIn(b, BEA)
    await signIn(a, ANA)
    for (const p of [a, b]) await setFlags(p, { 'ah-win-goals': '1', 'net-force-relay': null })
  })

  await step('Por WebRTC: A reta a B, gol de A, «¡HAS GANADO!» / «HAS PERDIDO» y partida finished', async () => {
    const r = await playToOneGoal(a, b, 'p2p', true)
    console.log(`     partida ${r.id}: ${r.status}, ${r.tries} golpe(s), transporte p2p`)
  })

  await step('Por relé (net-force-relay = 1): el gol también llega y la partida queda finished', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': '1' })
    const r = await playToOneGoal(a, b, 'relay', false)
    console.log(`     partida ${r.id}: ${r.status}, ${r.tries} golpe(s), transporte relay`)
  })

  await step('B cierra la pestaña a mitad de partida: A ve «Esperando al rival…» en menos de 5 s', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': null })
    await startMatch(a, b)
    await Promise.all([waitTransport(a, 'p2p', 15_000), waitTransport(b, 'p2p', 15_000)])
    await a.locator('.ah-wait').waitFor({ state: 'hidden' })
    const t0 = Date.now()
    await b.close()
    await a.locator('.ah-wait').waitFor({ state: 'visible', timeout: 5_000 })
    const s = ((Date.now() - t0) / 1000).toFixed(1)
    if ((await text(a, '.ah-wait')) !== 'Esperando al rival…') throw new Error('texto de espera: ' + (await text(a, '.ah-wait')))
    console.log(`     aviso a los ${s} s`)
    await a.screenshot({ path: join(SHOTS, 'airhockey-esperando.png') })
  })

  await ctxA.close()
  await ctxB.close()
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
