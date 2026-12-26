/**
 * Carreras entre dos navegadores, contra los emuladores y `vite dev`.
 * No forma parte de `npm test`. Se lanza a mano:
 *
 *   npx firebase emulators:exec --only auth,firestore,database "node e2e/racing.e2e.mjs"
 *
 * Mismo andamiaje que e2e/basketball.e2e.mjs: arranca su propio `vite dev` (con
 * VITE_USE_EMULATORS=true), vacía los emuladores, siembra la lista blanca y entra con correos
 * ficticios. En modo emuladores las vueltas se cambian con `localStorage['rc-laps']` (aquí 1),
 * el transporte en uso se lee en `.rc-root[data-transport]`, la última vista del juego queda en
 * `window.__rcView` y `localStorage['net-force-relay']` desactiva WebRTC.
 * Capturas en e2e/shots/ (fuera de git), escritorio 1280×800 e iPhone 13.
 *
 * El bot de Ana (anfitrión): cada ~50 ms lee `__rcView`, busca en la página el punto de la línea
 * central más cercano al coche (con memoria del último índice, para no saltar de tramo), apunta
 * al punto 150 u por delante, mantiene ArrowUp y pulsa ArrowLeft/ArrowRight según el signo del
 * error de ángulo (ángulo creciente = giro a la derecha en pantalla). Beto no se mueve: la
 * carrera acaba cuando Ana cruza la meta tras 1 vuelta y pasan los 30 s de gracia (gana Ana).
 * Si el bot se atasca (sin avanzar 6 s) se da marcha atrás un momento.
 *
 * Pestaña del rival cerrada: tras SILENCE_MS (3 s) sin oírle en plena carrera, `rivalSilent` pasa a
 * true y sale la tira «Esperando al rival…»; la carrera de A no se para. Al acabar, la pantalla de partida
 * desmonta el juego y `__rcView` desaparece: el bot guarda la última vista que vio.
 *
 * Aviso de fiabilidad: Chromium sin GPU de la nube va a ~14 fps; el bot sigue la línea con
 * tolerancia. En 4 ejecuciones seguidas pasó cada vez (vuelta de ~24-27 s de carrera, ~55 s de bot
 * en pared, más los 30 s de gracia). Cada carrera dura ~65 s.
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
// Capturas de la verificación del volante, los coches y los emojis (fuera de git, en .superpowers/).
const SHOTS_APP = join(ROOT, '.superpowers', 'sdd', '2026-12-20-volante-app', 'shots')
const PROJECT = 'casadelaossa-multiplayer'
const RTDB_NS = 'casadelaossa-multiplayer-default-rtdb'
const PORT = 5199
const BASE = `http://127.0.0.1:${PORT}/casadelaossa_multiplayer/`

const ANA = 'ana@example.com'
const BETO = 'beto@example.com'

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
  const emails = [ANA, BETO]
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

/** Al fallar un paso se captura cada página abierta (e2e/shots/fallo-rc-*.png). */
let openBrowser = null
async function failureShots() {
  let i = 0
  for (const ctx of openBrowser?.contexts() ?? []) {
    for (const page of ctx.pages()) await page.screenshot({ path: join(SHOTS, `fallo-rc-${++i}.png`) }).catch(() => {})
  }
}

let stepNo = 0
async function step(name, fn) {
  stepNo++
  // E2E_SKIP="2,3,4,5" salta pasos sueltos (para repetir uno solo mientras se depura).
  if ((process.env.E2E_SKIP ?? '').split(',').includes(String(stepNo))) return console.log(`SALTA ${stepNo}. ${name}`)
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

/**
 * A (desde el menú) reta a B a las carreras con el circuito «Indianápolis»; B acepta. Comprueba las
 * 6 tarjetas y el nombre en el aviso de B. Devuelve el id de la partida.
 */
async function startMatch(a, b, { track = 'Indianápolis', vsShot = null } = {}) {
  await go(a, '#/menu')
  await a.locator('.screen-menu').waitFor()
  await a.getByRole('button', { name: 'Retar a beto' }).click()
  const form = a.locator('.challenge-form')
  await form.waitFor()
  await form.locator('.game-choice', { hasText: 'Carreras' }).click()
  const cards = form.locator('.option-cards .option-card')
  await cards.first().waitFor()
  const n = await cards.count()
  if (n !== 6) throw new Error(`se esperaban 6 tarjetas de circuito y hay ${n}`)
  await cards.filter({ hasText: track }).click()
  await form.getByRole('button', { name: 'Enviar reto' }).click()
  await a.locator('.challenge-modal .waiting').waitFor()
  await b.locator('.toast').waitFor()
  const toast = await text(b, '.toast')
  if (!toast.includes(track)) throw new Error(`el aviso de B no dice «${track}»: ` + toast)
  await b.locator('.toast-accept').click()
  await Promise.all([a.locator('.vs-screen').waitFor(), b.locator('.vs-screen').waitFor()])
  // El VS lleva la línea de cara a cara: «Primera vez en …» o «Historial en …» (nunca vacía).
  const H2H = /^(Primera vez en |Historial en ).+/
  for (const p of [a, b]) {
    await p.waitForFunction(() => (document.querySelector('.vs-screen .h2h-line')?.textContent ?? '').trim().length > 0, null, { timeout: 8_000 })
    const t = (await text(p, '.vs-screen .h2h-line')).trim()
    if (!H2H.test(t)) throw new Error('línea de cara a cara en el VS: «' + t + '»')
  }
  if (vsShot) await b.screenshot({ path: join(SHOTS_APP, vsShot) })
  await Promise.all([a.locator('.rc-stage canvas').waitFor({ timeout: 30_000 }), b.locator('.rc-stage canvas').waitFor({ timeout: 30_000 })])
  // Escritorio: 😀 va junto a «Abandonar», en la misma fila (si no, la cabecera crece y el tablero se baja).
  const rows = await a.evaluate(() => {
    const y = (s) => document.querySelector(s)?.getBoundingClientRect().top
    return { toggle: y('.reactions-toggle'), leave: y('.btn-leave') }
  })
  if (rows.toggle == null || rows.leave == null || Math.abs(rows.toggle - rows.leave) > 12) throw new Error('en escritorio 😀 y «Abandonar» no van en la misma fila: ' + JSON.stringify(rows))
  const m = /#\/match\/([^/?]+)/.exec(new URL(a.url()).hash)
  if (!m) throw new Error('A no está en #/match/<id>: ' + a.url())
  return decodeURIComponent(m[1])
}

/** Abandona la partida en curso desde la cabecera y espera la tarjeta de resultado. */
async function abandon(page) {
  await page.locator('.btn-leave').click()
  await page.getByRole('button', { name: 'Abandonar' }).last().click()
  await page.locator('.result-card').waitFor({ timeout: 30_000 })
}

/** Elige la reacción `i` en el 😀 de `page`. */
async function sendEmoji(page, i) {
  await page.locator('.reactions-toggle').click()
  await page.locator(`.reaction-btn[data-i="${i}"]`).click()
}

/**
 * Cabecera de la partida a 390 px: sin desbordar, 😀 y «Abandonar» visibles, enteros (≥ 44 px) y en una
 * sola fila (el texto no se parte en dos líneas).
 */
async function checkHeader(page) {
  const r = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, lines: Math.round(b.height / parseFloat(getComputedStyle(el).lineHeight || '16')) }
    }
    const head = document.querySelector('.match-head')
    return {
      vw: document.documentElement.clientWidth,
      docW: document.documentElement.scrollWidth,
      headScroll: head.scrollWidth,
      headClient: head.clientWidth,
      toggle: box('.reactions-toggle'),
      leave: box('.btn-leave'),
      vs: box('.match-vs'),
      game: box('.match-game'),
    }
  })
  const bad = []
  if (r.vw !== 390) bad.push('viewport ' + r.vw)
  if (r.docW > r.vw) bad.push(`la página desborda: ${r.docW} > ${r.vw}`)
  if (r.headScroll > r.headClient) bad.push(`la cabecera desborda: ${r.headScroll} > ${r.headClient}`)
  for (const k of ['toggle', 'leave']) {
    const b = r[k]
    if (!b) bad.push(k + ' no existe')
    else {
      if (b.x < 0 || b.r > r.vw) bad.push(`${k} fuera de pantalla (${b.x.toFixed(0)}..${b.r.toFixed(0)})`)
      if (b.h < 44) bad.push(`${k} mide ${b.h.toFixed(0)} px de alto`)
    }
  }
  if (r.leave && r.leave.h > 60) bad.push(`«Abandonar» se parte en varias líneas (${r.leave.h.toFixed(0)} px)`)
  if (r.toggle && r.leave && Math.abs(r.toggle.y - r.leave.y) > 24) bad.push('😀 y «Abandonar» no están en la misma fila')
  if (bad.length) throw new Error('cabecera a 390 px: ' + bad.join('; ') + ' ' + JSON.stringify(r))
  return r
}

const waitTransport = (page, want, timeout) =>
  page.waitForFunction((w) => document.querySelector('.rc-root')?.dataset.transport === w, want, { timeout })
const transportOf = (page) => page.evaluate(() => document.querySelector('.rc-root')?.dataset.transport ?? null)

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

/** Juega una carrera de 1 vuelta con el transporte `want`: A conduce, B quieto; resultado, ELO y partida. */
async function playRace(a, b, want, shots) {
  const id = await startMatch(a, b)
  await Promise.all([waitTransport(a, want, 20_000), waitTransport(b, want, 20_000)])
  const seenA = new Set()
  const seenB = new Set()
  // Solo se anota mientras el juego está montado (al acabar, la pantalla cambia al resultado).
  const sample = async () => {
    const [ta, tb] = [await transportOf(a), await transportOf(b)]
    if (ta) seenA.add(ta)
    if (tb) seenB.add(tb)
  }
  await sample()
  // Los dos pasan por «countdown» (se comprueba abajo con las fases anotadas) y llegan a «racing».
  await Promise.all([
    a.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 }),
    b.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 }),
  ])
  for (const [name, p] of [['A', a], ['B', b]]) {
    const ph = await phasesOf(p)
    if (!ph.includes('countdown')) throw new Error(`${name} no ha pasado por la cuenta atrás (fases vistas: ${ph})`)
  }
  if (shots) {
    await a.screenshot({ path: join(SHOTS, 'carreras-salida-anfitrion.png') })
    await b.screenshot({ path: join(SHOTS, 'carreras-salida-invitado.png') })
  }
  const tStart = Date.now()
  const log = []
  const r = await hostDrives(a, 150_000, async () => {
    await sample()
    log.push(`${((Date.now() - tStart) / 1000).toFixed(0)}s A=${[...seenA]} B=${[...seenB]}`)
  })
  if (seenA.size !== 1 || !seenA.has(want) || seenB.size !== 1 || !seenB.has(want)) {
    throw new Error(`transporte: A ${[...seenA]} · B ${[...seenB]} (se esperaba ${want}); ${log.join(' | ')}`)
  }
  const fin = r.last
  if (!fin || fin.finish.host == null) throw new Error(`A no ha cruzado la meta (fase ${fin?.phase}, vuelta ${fin?.lap}, ${fin?.dist?.toFixed(0)} u)`)
  // B no se mueve: la carrera acaba a los 30 s de gracia tras la llegada de A.
  await a.locator('.result-card.is-win').waitFor({ timeout: 60_000 })
  await b.locator('.result-card.is-loss').waitFor({ timeout: 30_000 })
  const ta = (await text(a, '.result-title')).toUpperCase()
  const tb = (await text(b, '.result-title')).toUpperCase()
  if (ta !== '¡HAS GANADO!') throw new Error('título de A: ' + ta)
  if (tb !== 'HAS PERDIDO') throw new Error('título de B: ' + tb)
  for (const p of [a, b]) await expectStatsTable(p, 'Tiempo')
  for (const [p, sign] of [[a, '+'], [b, '-']]) {
    await p.waitForFunction(() => document.querySelector('.result-player.is-me .result-delta:not(.is-pending)'), null, { timeout: 15_000 })
    const d = (await text(p, '.result-player.is-me .result-delta')).replace('−', '-').trim()
    if (!d.startsWith(sign)) throw new Error(`delta de ELO inesperado: «${d}» (se esperaba ${sign})`)
  }
  if (shots) {
    await a.screenshot({ path: join(SHOTS, 'carreras-resultado-ganador.png') })
    await b.screenshot({ path: join(SHOTS, 'carreras-resultado-perdedor.png') })
  }
  let status = ''
  for (let i = 0; i < 50; i++) {
    status = await matchStatus(id)
    if (status !== 'active') break
    await sleep(200)
  }
  if (status !== 'finished' && status !== 'applied') throw new Error(`la partida ${id} ha quedado '${status}'`)
  return { id, status, driveMs: r.ms, raceMs: fin.finish.host }
}

/** Anota las fases vistas en `window.__phases` (el juego se monta y desmonta; la cuenta atrás dura 3 s a ~14 fps). */
const recordPhases = (ctx) =>
  ctx.addInitScript(() => {
    window.__phases = []
    setInterval(() => {
      const ph = window.__rcView?.phase
      if (ph && window.__phases[window.__phases.length - 1] !== ph) window.__phases.push(ph)
    }, 30)
  })
const phasesOf = (page) => page.evaluate(() => window.__phases ?? [])

// ------------------------------------------------------------------ recorrido

async function run(browser) {
  const ctxA = await browser.newContext(DESKTOP)
  const ctxB = await browser.newContext(DESKTOP)
  await recordPhases(ctxA)
  await recordPhases(ctxB)
  const a = await ctxA.newPage()
  const b = await ctxB.newPage()

  await step('A y B entran; una vuelta (rc-laps = 1)', async () => {
    await signIn(b, BETO)
    await signIn(a, ANA)
    for (const p of [a, b]) await setFlags(p, { 'rc-laps': '1', 'net-force-relay': null })
  })

  await step('Por WebRTC: 6 tarjetas, aviso «Indianápolis», p2p, cuenta atrás, A conduce y gana; ELO y partida finished', async () => {
    const r = await playRace(a, b, 'p2p', true)
    console.log(`     partida ${r.id}: ${r.status}, tiempo de A ${r.raceMs} ms, bot ${(r.driveMs / 1000).toFixed(0)} s`)
  })

  await step('Por relé (net-force-relay = 1): lo mismo con data-transport = relay', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': '1' })
    const r = await playRace(a, b, 'relay', false)
    console.log(`     partida ${r.id}: ${r.status}, tiempo de A ${r.raceMs} ms, bot ${(r.driveMs / 1000).toFixed(0)} s`)
  })

  // Mitad de carrera: si el rival calla ≥ 3 s, A ve el aviso «Esperando al rival…» y su coche sigue (la carrera no se para).
  await step('B cierra la pestaña a mitad de carrera: A ve «Esperando al rival…» en menos de 5 s y sigue en «racing»; A abandona', async () => {
    for (const p of [a, b]) await setFlags(p, { 'net-force-relay': null })
    await startMatch(a, b)
    await Promise.all([
      a.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 }),
      b.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 }),
    ])
    await sleep(1500)
    if (await a.locator('.rc-wait').isVisible()) throw new Error('el aviso ya se veía con B conectado')
    if (await a.evaluate(() => window.__rcView.rivalSilent)) throw new Error('rivalSilent con B conectado')
    const t0 = Date.now()
    await ctxB.close()
    await a.locator('.rc-wait').waitFor({ state: 'visible', timeout: 5_000 })
    const sec = ((Date.now() - t0) / 1000).toFixed(1)
    if ((await text(a, '.rc-wait')) !== 'Esperando al rival…') throw new Error('texto de espera: ' + (await text(a, '.rc-wait')))
    const v = await a.evaluate(() => ({ phase: window.__rcView.phase, silent: window.__rcView.rivalSilent }))
    if (v.phase !== 'racing' || !v.silent) throw new Error(`con el rival en silencio se esperaba racing + rivalSilent: ${JSON.stringify(v)}`)
    console.log(`     aviso a los ${sec} s; A sigue en «racing»`)
    await a.screenshot({ path: join(SHOTS, 'carreras-esperando.png') })
    // Se cierra la partida para poder empezar otra: A abandona.
    await abandon(a)
  })

  await step('Móvil (iPhone 13) para B: se ve el pad y, al tocar ◀, el coche acelera solo y gira', async () => {
    const m = await newPlayer(browser, IPHONE, BETO)
    // El control por defecto es el volante; este paso prueba los botones ◀ ▶.
    await m.ctx.addInitScript(() => localStorage.setItem('rc-steer', 'arrows'))
    await setFlags(m.page, { 'rc-laps': '1', 'net-force-relay': null, 'rc-steer': 'arrows' })
    await go(a, '#/menu')
    await startMatch(a, m.page)
    await Promise.all([waitTransport(a, 'p2p', 20_000), waitTransport(m.page, 'p2p', 20_000)])
    await m.page.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 })
    const pad = m.page.locator('.rc-pad')
    await pad.waitFor({ state: 'visible' })
    for (const sel of ['.rc-btn-left', '.rc-btn-right', '.rc-btn-brake', '.rc-btn-drift']) {
      const box = await m.page.locator(sel).boundingBox()
      if (!box || box.width < 44 || box.height < 44) throw new Error(`${sel} mide ${box?.width}×${box?.height} (< 44 px)`)
    }
    const before = await viewOf(m.page)
    const lb = await m.page.locator('.rc-btn-left').boundingBox()
    const cx = lb.x + lb.width / 2
    const cy = lb.y + lb.height / 2
    const cdp = await m.ctx.newCDPSession(m.page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', cx, cy)
    // Giro acumulado con pasos cortos (a ~14 fps cada paso es pequeño y el ángulo no se ambigua al envolver).
    let prev = before.angle
    let turned = 0
    let mid = before
    for (let k = 0; k < 20; k++) {
      await sleep(125)
      mid = await viewOf(m.page)
      turned += Math.atan2(Math.sin(mid.angle - prev), Math.cos(mid.angle - prev))
      prev = mid.angle
    }
    await m.page.screenshot({ path: join(SHOTS, 'carreras-movil-pad.png') })
    await touch('touchEnd', cx, cy)
    // Ángulo creciente = giro a la derecha en pantalla: ◀ debe dar un cambio negativo.
    if (mid.speed < 20) throw new Error(`el coche de B no ha acelerado solo (velocidad ${mid.speed.toFixed(1)})`)
    if (turned > -0.15) throw new Error(`◀ debía girar a la izquierda (cambio de ángulo negativo) y dio ${turned.toFixed(2)} rad`)
    console.log(`     velocidad ${mid.speed.toFixed(0)} u/s, giro ${turned.toFixed(2)} rad`)
    await m.ctx.close()
    // B ya no está: A abandona para dejar libre la siguiente partida.
    await abandon(a)
  })

  // Volante en pantalla (el modo por defecto), emojis y cabecera a 390 px, con el F1 de Indianápolis.
  await step('iPhone 13 (volante por defecto): arrastrar el volante gira el coche; emojis en las dos direcciones; cabecera 390 px', async () => {
    const m = await newPlayer(browser, IPHONE, BETO)
    await setFlags(m.page, { 'rc-laps': '1', 'net-force-relay': null, 'rc-steer': null })
    await go(a, '#/menu')
    await go(m.page, '#/menu')
    await startMatch(a, m.page, { vsShot: 'vs-cara-a-cara.png' })
    await Promise.all([waitTransport(a, 'p2p', 20_000), waitTransport(m.page, 'p2p', 20_000)])
    await m.page.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 })
    if ((await m.page.locator('.rc-pad').getAttribute('data-steer')) !== 'wheel') throw new Error('el modo por defecto no es «wheel»')
    const wheel = m.page.locator('.rc-wheel')
    await wheel.waitFor({ state: 'visible' })
    const wb = await wheel.boundingBox()
    const cx = wb.x + wb.width / 2
    const cy = wb.y + wb.height / 2
    const rad = wb.width * 0.38
    const at = (deg) => [cx + rad * Math.sin((deg * Math.PI) / 180), cy - rad * Math.cos((deg * Math.PI) / 180)]
    const cdp = await m.ctx.newCDPSession(m.page)
    const touch = (type, [x, y]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    // Se agarra el volante arriba y se gira 70° en el sentido de las agujas (derecha): el ángulo del coche debe crecer.
    const before = await viewOf(m.page)
    await touch('touchStart', at(0))
    for (let d = 5; d <= 70; d += 5) await touch('touchMove', at(d))
    let prev = before.angle
    let turned = 0
    let mid = before
    let topSpeed = 0
    // Con el volante a 70° el coche acaba saliéndose a la hierba: se mide el giro al empezar y la punta de velocidad.
    for (let k = 0; k < 8; k++) {
      await sleep(125)
      mid = await viewOf(m.page)
      topSpeed = Math.max(topSpeed, mid.speed)
      turned += Math.atan2(Math.sin(mid.angle - prev), Math.cos(mid.angle - prev))
      prev = mid.angle
    }
    const rot = await wheel.evaluate((el) => el.style.transform)
    await m.page.screenshot({ path: join(SHOTS_APP, 'carreras-volante-f1.png') })
    await touch('touchEnd', at(70))
    if (topSpeed < 20) throw new Error(`el coche no ha acelerado solo (velocidad máxima ${topSpeed.toFixed(1)})`)
    if (turned < 0.15) throw new Error(`el volante a la derecha debía girar el coche a la derecha (ángulo creciente) y dio ${turned.toFixed(2)} rad`)
    const deg = Number(/rotate\((-?[\d.]+)deg\)/.exec(rot)?.[1] ?? NaN)
    if (!(deg > 50 && deg <= 90)) throw new Error('el volante dibujado no ha girado como el dedo: ' + rot)
    console.log(`     volante ${deg.toFixed(0)}°, velocidad máx. ${topSpeed.toFixed(0)} u/s, giro ${turned.toFixed(2)} rad`)
    // Soltado: vuelve al centro.
    await m.page.waitForFunction(() => /rotate\(0(deg)?\)/.test(document.querySelector('.rc-wheel').style.transform), null, { timeout: 3_000 })

    // Emojis: B → A y, pasados 2 s (límite de ritmo), A → B. La burbuja va en la tarjeta del que la envía.
    await sendEmoji(m.page, 1)
    await a.locator('.match-opponent .reaction-bubble', { hasText: '😱' }).waitFor({ timeout: 5_000 })
    // En el móvil las tarjetas no se ven durante la carrera: sale la burbuja de reserva, junto a «Abandonar».
    await m.page.locator('.match-vs .reaction-bubble', { hasText: '😱' }).waitFor({ timeout: 2_000 })
    await sleep(2_100)
    await sendEmoji(a, 3)
    await m.page.locator('.match-vs .reaction-bubble', { hasText: '👏' }).waitFor({ timeout: 5_000 })
    await m.page.screenshot({ path: join(SHOTS_APP, 'emoji-burbuja.png') })
    await m.page.waitForFunction(() => !document.querySelector('.reaction-bubble'), null, { timeout: 4_000 })
    // Cabecera con el selector abierto (el caso más ancho) y cerrado.
    await m.page.locator('.reactions-toggle').click()
    await checkHeader(m.page)
    await m.page.screenshot({ path: join(SHOTS_APP, 'cabecera-390.png') })
    await m.page.locator('.reactions-toggle').click()
    await checkHeader(m.page)
    await m.ctx.close()
    await abandon(a)
  })

  await step('iPhone 13 (joystick): empujar hacia abajo en la pantalla pone el morro hacia abajo; sin barra de la app', async () => {
    const m = await newPlayer(browser, IPHONE, BETO)
    await setFlags(m.page, { 'rc-laps': '1', 'net-force-relay': null, 'rc-steer': 'stick' })
    await go(a, '#/menu')
    await go(m.page, '#/menu')
    await startMatch(a, m.page)
    await m.page.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 })
    if (await m.page.locator('.app-header').isVisible()) throw new Error('la barra de la app se ve durante la carrera')
    if (!(await m.page.locator('.btn-leave').isVisible())) throw new Error('no se ve «Abandonar»')
    const z = await m.page.locator('.rc-stick').boundingBox()
    const x = z.x + z.width / 2
    const y = z.y + z.height / 2
    const cdp = await m.ctx.newCDPSession(m.page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', x, y)
    await touch('touchMove', x, y + 40)
    // El coche sale mirando a la derecha y gira solo hasta quedar mirando hacia abajo (π/2), sin pasarse.
    const down = () => m.page.waitForFunction(() => Math.abs(Math.atan2(-Math.cos(window.__rcView.me.car.angle), Math.sin(window.__rcView.me.car.angle))) < 0.12, null, { timeout: 8_000 })
    await down()
    await sleep(700)
    await down()
    await m.page.screenshot({ path: join(SHOTS, 'carreras-movil-joystick.png') })
    await touch('touchEnd', x, y)
    await m.ctx.close()
    await abandon(a)
  })

  // Coche de rally en Amorebieta (tierra).
  await step('iPhone 13: Amorebieta con el coche de rally (captura)', async () => {
    const m = await newPlayer(browser, IPHONE, BETO)
    await setFlags(m.page, { 'rc-laps': '1', 'net-force-relay': null, 'rc-steer': null })
    await go(a, '#/menu')
    await go(m.page, '#/menu')
    await startMatch(a, m.page, { track: 'Amorebieta' })
    await m.page.waitForFunction(() => window.__rcView?.phase === 'racing', null, { timeout: 30_000 })
    await sleep(1_500)
    await m.page.screenshot({ path: join(SHOTS_APP, 'carreras-amorebieta-rally.png') })
    await m.ctx.close()
    await abandon(a)
  })

  await ctxA.close()
}

// --------------------------------------------------------------------- arranque

mkdirSync(SHOTS, { recursive: true })
mkdirSync(SHOTS_APP, { recursive: true })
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
