/**
 * Torneo de carreras de principio a fin, contra los emuladores y `vite dev`.
 * No forma parte de `npm test`. Se lanza a mano:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/torneo.e2e.mjs"
 *
 * Mismo andamiaje y mismo bot conductor que e2e/racing.e2e.mjs (1 vuelta con `rc-laps`).
 * Ana es la administradora (no juega). Beto se apunta primero: con el mismo ELO es la cabeza 1
 * y pasa exento a la final; Bea y Carla (iPhone 13) juegan la semifinal corriendo de verdad.
 * La final la decide Ana con «Fijar ganador».
 * Capturas (t6-*) en .superpowers/sdd/2026-12-22-torneo-carreras/shots/ (fuera de git).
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
const SHOTS = join(ROOT, '.superpowers', 'sdd', '2026-12-22-torneo-carreras', 'shots')
const PROJECT = 'casadelaossa-multiplayer'
const RTDB_NS = 'casadelaossa-multiplayer-default-rtdb'
const PORT = 5198
const BASE = `http://127.0.0.1:${PORT}/casadelaossa_multiplayer/`
const FIRESTORE = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`

const ANA = 'ana@example.com'
const BETO = 'beto@example.com'
const BEA = 'bea@example.com'
const CARLA = 'carla@example.com'

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
const IPHONE = { ...devices['iPhone 13'] }
const CUP = 'Copa de prueba'
const GP = 'GP Fernando Alonso'

// ---------------------------------------------------------------- utilidades

const OWNER = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

async function http(method, url, body) {
  const res = await fetch(url, { method, headers: OWNER, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
  return res
}

/** Vacía los tres emuladores y siembra config/allowlist (Ana admin) y su espejo en RTDB. */
async function seed() {
  await http('DELETE', `http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`)
  await http('DELETE', `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`)
  await http('DELETE', `http://127.0.0.1:9000/.json?ns=${RTDB_NS}`)
  const emails = [ANA, BETO, BEA, CARLA]
  const arr = (list) => ({ arrayValue: { values: list.map((e) => ({ stringValue: e })) } })
  await http('PATCH', `${FIRESTORE}/config/allowlist`, { fields: { emails: arr(emails), admins: arr([ANA]) } })
  const key = (e) => e.replaceAll('.', ',')
  await http('PUT', `http://127.0.0.1:9000/.json?ns=${RTDB_NS}`, {
    allowlist: Object.fromEntries(emails.map((e) => [key(e), true])),
  })
}

/** Campos de un documento leídos con privilegios de propietario (valores ya desenvueltos). */
async function readDoc(path) {
  const res = await http('GET', `${FIRESTORE}/${path}`)
  const fields = (await res.json()).fields ?? {}
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, 'nullValue' in v ? null : Object.values(v)[0]]))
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

/** Al fallar un paso se captura cada página abierta (e2e/shots/t6-fallo-*.png). */
let openBrowser = null
async function failureShots() {
  let i = 0
  for (const ctx of openBrowser?.contexts() ?? []) {
    for (const page of ctx.pages()) await page.screenshot({ path: join(SHOTS, `t6-fallo-${++i}.png`) }).catch(() => {})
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

/** Entra con el formulario de prueba y, si es la primera vez, crea el avatar. Termina en el menú. */
async function signIn(page, email) {
  await page.goto(BASE + '#/menu')
  await page.locator('.dev-sign-in input[name=email]').fill(email)
  await page.locator('.dev-sign-in button[type=submit]').click()
  const first = await Promise.race([
    page.locator('.screen-menu').waitFor().then(() => 'menu'),
    page.getByRole('button', { name: 'Crear mi avatar' }).waitFor().then(() => 'avatar'),
    // Con una partida recién acabada sin ver, la app abre su resultado.
    page.locator('.result-card').waitFor().then(() => 'result'),
  ])
  if (first === 'result') {
    await go(page, '#/menu')
    await page.locator('.screen-menu').waitFor()
  }
  if (first === 'avatar') {
    await page.getByRole('button', { name: 'Crear mi avatar' }).click()
    await page.getByRole('button', { name: 'Sí, es mi avatar' }).click()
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

/** Resumen de la vista del juego (solo con emuladores), o null. */
const viewOf = (page) =>
  page.evaluate(() => {
    const v = window.__rcView
    if (!v) return null
    const c = v.me.car
    return {
      phase: v.phase, raceMs: v.raceMs, lap: v.me.progress.lap, laps: v.laps, dist: v.me.progress.dist,
      x: c.x, y: c.y, angle: c.angle, speed: Math.hypot(c.vx, c.vy), transport: v.transport, finish: v.finishTimes,
    }
  })

/** Error de ángulo hacia el punto de la línea central `ahead` u por delante; `i` es la memoria del índice. */
const aim = (page, ahead, hint) =>
  page.evaluate(([ahead, hint]) => {
    const v = window.__rcView
    if (!v) return null
    const { pts } = v.track
    const c = v.me.car
    const n = pts.length
    let best = -1
    let bd = Infinity
    const consider = (k) => {
      const d = (pts[k].x - c.x) ** 2 + (pts[k].y - c.y) ** 2
      if (d < bd) { bd = d; best = k }
    }
    if (hint >= 0) for (let o = -25; o <= 25; o++) consider(((hint + o) % n + n) % n)
    else for (let k = 0; k < n; k++) consider(k)
    const step = Math.max(1, Math.round(ahead / (v.track.length / n)))
    const t = pts[(best + step) % n]
    let err = Math.atan2(t.y - c.y, t.x - c.x) - c.angle
    err = Math.atan2(Math.sin(err), Math.cos(err))
    return { i: best, err, off: Math.sqrt(bd) }
  }, [ahead, hint])

/**
 * Ana conduce siguiendo la línea central hasta que A muestre la tarjeta de resultado (máx. `maxMs`).
 * Devuelve { laps cumplidas, ms }. Las teclas se mantienen con Playwright.
 */
async function hostDrives(a, maxMs, onTick) {
  const down = new Set()
  const set = async (want) => {
    for (const k of [...down]) if (!want.has(k)) { await a.keyboard.up(k); down.delete(k) }
    for (const k of want) if (!down.has(k)) { await a.keyboard.down(k); down.add(k) }
  }
  const t0 = Date.now()
  let hint = -1
  let lastDist = -Infinity
  let lastProgressAt = Date.now()
  let reverseUntil = 0
  let lastTick = 0
  let last = null
  try {
    while (Date.now() - t0 < maxMs) {
      if ((await a.locator('.result-card').count()) > 0) break
      const v = await viewOf(a)
      if (v) last = v
      if (!v || v.phase !== 'racing') { await set(new Set()); await sleep(80); continue }
      if (Date.now() - lastProgressAt > 6000) { reverseUntil = Date.now() + 900; lastProgressAt = Date.now() }
      if (v.dist > lastDist + 20) { lastDist = v.dist; lastProgressAt = Date.now() }
      if (onTick && Date.now() - lastTick > 1500) { lastTick = Date.now(); await onTick() }
      const g = await aim(a, 150, hint)
      if (!g) { await sleep(50); continue }
      hint = g.i
      const want = new Set()
      if (Date.now() < reverseUntil) want.add('ArrowDown')
      else {
        // Con mucho error se levanta el pie para no salirse; con poco, a fondo.
        if (Math.abs(g.err) < 1.0) want.add('ArrowUp')
        if (g.err > 0.05) want.add('ArrowRight')
        else if (g.err < -0.05) want.add('ArrowLeft')
      }
      await set(want)
      await sleep(50)
    }
  } finally {
    await set(new Set())
  }
  // Al acabar, la pantalla de partida desmonta el juego: se devuelve la última vista vista.
  return { ms: Date.now() - t0, last }
}

// ------------------------------------------------------------------ escenario

/** Espera a que el texto (sin mayúsculas del CSS) del primer `sel` cumpla `re`. */
async function expectText(page, sel, re, timeout = 20_000) {
  try {
    await page.waitForFunction(
      ([sel, src]) => new RegExp(src).test(document.querySelector(sel)?.textContent ?? ''),
      [sel, re.source],
      { timeout },
    )
  } catch {
    const got = await page.evaluate((s) => document.querySelector(s)?.textContent ?? '(no existe)', sel)
    throw new Error(`«${sel}» no cumple ${re}: «${got}»`)
  }
}

const CARD = '.tournament-card'
const slot = (sid) => `.tb-slot[data-slot="${sid}"]`

/** Captura con la pantalla ya quieta (fuentes cargadas y sin animaciones de entrada a medias). */
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await sleep(900)
  await page.screenshot({ path: join(SHOTS, `t6-${name}.png`) })
}

async function run(browser) {
  let ana, beto, bea, carla, tid, semiWinner, semiCircuit

  await step('el admin crea «Copa de prueba»', async () => {
    ana = await newPlayer(browser, DESKTOP, ANA)
    await go(ana.page, '#/admin')
    const panel = ana.page.locator('.admin-tournament')
    await panel.locator('input[name=name]').fill(CUP)
    await panel.getByRole('button', { name: 'Crear torneo' }).click()
    await expectText(ana.page, '.admin-tournament', /Copa de prueba · inscripción abierta/)
  })

  await step('tres usuarios se apuntan desde la tarjeta del menú', async () => {
    // Beto entra el primero: a igual ELO, el orden de inscripción da la cabeza 1.
    beto = await newPlayer(browser, DESKTOP, BETO)
    bea = await newPlayer(browser, DESKTOP, BEA)
    carla = await newPlayer(browser, IPHONE, CARLA)
    let n = 0
    for (const p of [beto, bea, carla]) {
      await expectText(p.page, CARD, /Copa de prueba/)
      await p.page.locator(CARD).getByRole('button', { name: 'Me apunto' }).click()
      await p.page.locator(CARD).getByRole('button', { name: 'Me borro' }).waitFor()
      n++
      await expectText(ana.page, '.admin-tournament', new RegExp(`${n} inscrito`))
    }
    for (const p of [beto, bea, carla]) await expectText(p.page, CARD, /3 inscritos/)
  })

  await step('el admin cierra y sortea: la cabeza 1 pasa exenta a la final', async () => {
    const panel = ana.page.locator('.admin-tournament')
    await panel.getByRole('button', { name: 'Cerrar inscripción y sortear' }).click()
    await ana.page.getByRole('button', { name: 'Sortear', exact: true }).click()
    await expectText(ana.page, '.admin-tournament', /en juego.*Semifinal · bea contra carla/)
    const href = await beto.page.locator(`${CARD} .tc-view`).getAttribute('href')
    tid = new URLSearchParams(href.split('?')[1]).get('id') ?? /torneo\/([^/?]+)/.exec(href)?.[1]
    if (!tid) throw new Error('no se saca el id del torneo de ' + href)
    await expectText(beto.page, CARD, /Final: esperando a tu rival/)
    await go(beto.page, `#/torneo/${tid}`)
    await expectText(beto.page, slot('r0-0'), /beto.*exento/)
    await expectText(beto.page, slot('r1-0'), /beto—GP Fernando Alonso · esperando/)
  })

  await step('los otros dos ven «Semifinal: te toca contra …» (capturas del menú)', async () => {
    await expectText(bea.page, CARD, /Semifinal: te toca contra carla · quedan 2 días/)
    await expectText(carla.page, CARD, /Semifinal: te toca contra bea · quedan 2 días/)
    await bea.page.locator(CARD).getByRole('button', { name: 'Retar' }).waitFor()
    await carla.page.locator(CARD).getByRole('button', { name: 'Retar' }).waitFor()
    // Móvil: los iconos no pisan «¡A jugar!!» y «Elegir juego» queda por encima del rótulo (44 px).
    await carla.page.evaluate(() => document.fonts.ready)
    const m = await carla.page.evaluate(() => {
      const title = document.querySelector('.play-title')
      const icons = [...document.querySelectorAll('.play-icon')]
      return {
        gap: Math.min(...icons.map((i) => i.offsetTop)) - (title.offsetTop + title.offsetHeight),
        rows: new Set(icons.map((i) => i.offsetTop)).size,
        ctaBottom: document.querySelector('.play-cta').getBoundingClientRect().bottom,
        limit: window.innerHeight - 44,
      }
    })
    if (m.gap < 12 || m.rows !== 1 || m.ctaBottom > m.limit) throw new Error('mosaico «¡A jugar!!» en móvil: ' + JSON.stringify(m))
    await shot(bea.page, 'menu-escritorio')
    await shot(carla.page, 'menu-iphone')
  })

  await step('Bea reta, corren 1 vuelta en el circuito del cruce y gana Bea', async () => {
    const a = bea.page
    const b = carla.page
    for (const p of [a, b]) await setFlags(p, { 'rc-laps': '1' })
    semiCircuit = (await readDoc(`tournaments/${tid}/slots/r0-1`)).circuit
    await a.locator(CARD).getByRole('button', { name: 'Retar' }).click()
    await a.locator('.challenge-modal .waiting').waitFor()
    await b.locator('.toast').waitFor()
    await b.locator('.toast-accept').click()
    await Promise.all([a.locator('.rc-stage canvas').waitFor({ timeout: 30_000 }), b.locator('.rc-stage canvas').waitFor({ timeout: 30_000 })])
    await a.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 })
    const matchId = decodeURIComponent(/#\/match\/([^/?]+)/.exec(new URL(a.url()).hash)[1])
    const annotated = (await readDoc(`tournaments/${tid}/slots/r0-1`)).matchId
    if (annotated !== matchId) throw new Error(`el cruce anota «${annotated}» y la partida es «${matchId}»`)
    const r = await hostDrives(a, 180_000)
    if (!r.last || r.last.finish.host == null) throw new Error(`Bea no ha cruzado la meta (${semiCircuit}, ${r.last?.dist?.toFixed(0)} u)`)
    await a.locator('.result-card.is-win').waitFor({ timeout: 60_000 })
    await b.locator('.result-card.is-loss').waitFor({ timeout: 30_000 })
    semiWinner = 'bea'
    console.log(`     semifinal en «${semiCircuit}», 1 vuelta en ${(r.last.finish.host / 1000).toFixed(1)} s`)
  })

  await step('la ganadora aparece en la final del cuadro sin intervención', async () => {
    // Beto sigue mirando el cuadro desde antes de la carrera.
    await expectText(beto.page, slot('r1-0'), /betobeaGP Fernando Alonso · quedan 2 días/, 30_000)
    await expectText(beto.page, slot('r0-1'), /bea.*carla.*· carrera/)
    const s = await readDoc(`tournaments/${tid}/slots/r0-1`)
    if (s.how !== 'race') throw new Error('how del cruce: ' + s.how)
    await shot(beto.page, 'cuadro-escritorio')
    await carla.page.locator('.result-card').getByRole('link', { name: 'Ver cuadro' }).click()
    await expectText(carla.page, slot('r1-0'), /betobea/)
    await shot(carla.page, 'cuadro-iphone')
    // La columna de la final, deslizando el cuadro de lado.
    await carla.page.locator(slot('r1-0')).scrollIntoViewIfNeeded()
    await shot(carla.page, 'cuadro-iphone-final')
    await go(bea.page, '#/menu')
    await expectText(bea.page, CARD, /Final: te toca contra beto/)
  })

  await step('el admin decide la final con «Fijar ganador» → torneo terminado y 🏆 en el menú', async () => {
    const final = ana.page.locator('.admin-tournament article[data-slot="r1-0"]')
    await final.getByRole('button', { name: 'Fijar ganador' }).click()
    await final.getByRole('button', { name: semiWinner, exact: true }).click()
    await ana.page.locator('.modal, dialog, [role=dialog]').last().getByRole('button', { name: 'Fijar ganador' }).click()
    await expectText(ana.page, '.admin-tournament', /No hay ningún torneo abierto/)
    const t = await readDoc(`tournaments/${tid}`)
    if (t.status !== 'finished' || !t.champion) throw new Error('torneo: ' + JSON.stringify(t))
    for (const p of [beto, bea, carla]) await go(p.page, '#/menu')
    // La campeona, en su saludo; los demás, en su lista de amigos. La tarjeta desaparece.
    await expectText(bea.page, '.screen-menu', /Hola, bea 🏆/i)
    await expectText(beto.page, '.mf-list', /bea 🏆/)
    await expectText(carla.page, '.mf-list', /bea 🏆/)
    for (const p of [beto, bea, carla]) await p.page.locator('.menu-tournament').waitFor({ state: 'hidden' })
    await shot(bea.page, 'campeona-menu-escritorio')
    await carla.page.locator('.mf-list').scrollIntoViewIfNeeded()
    await shot(carla.page, 'campeona-menu-iphone')
    await go(beto.page, `#/torneo/${tid}`)
    await expectText(beto.page, '.tb-status', /Campeón: bea 🏆/)
    await shot(beto.page, 'cuadro-terminado-escritorio')
  })

  await step(`carrera normal en «${GP}» (capturas)`, async () => {
    const a = bea.page
    const b = carla.page
    for (const p of [a, b]) {
      await go(p, '#/menu')
      await p.locator('.screen-menu').waitFor()
    }
    await a.getByRole('button', { name: 'Retar a carla' }).click()
    const form = a.locator('.challenge-form')
    await form.locator('.game-choice', { hasText: 'Carreras' }).click()
    await form.locator('.option-cards .option-card', { hasText: GP }).click()
    await form.getByRole('button', { name: 'Enviar reto' }).click()
    await b.locator('.toast').waitFor()
    await b.locator('.toast-accept').click()
    await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 40_000 })))
    // El anfitrión avanza unos segundos por el trazado y se captura en marcha.
    let n = 0
    await hostDrives(a, 14_000, async () => {
      if (++n === 4) await a.screenshot({ path: join(SHOTS, 't6-carrera-gp-escritorio.png') })
    })
    await b.screenshot({ path: join(SHOTS, 't6-carrera-gp-iphone.png') })
    const v = await viewOf(a)
    if (!v || !(v.dist > 200)) throw new Error('el coche no avanza en el GP: ' + JSON.stringify(v))
    await a.locator('.btn-leave').click()
    await a.getByRole('button', { name: 'Abandonar' }).last().click()
    await a.locator('.result-card').waitFor({ timeout: 30_000 })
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
