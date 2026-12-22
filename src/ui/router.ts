/** Enrutado por hash: '#/match/abc' → { name: 'match', params: { id: 'abc' } }. */

export type RouteName = 'login' | 'avatar' | 'menu' | 'juegos' | 'amigos' | 'match' | 'result' | 'analisis' | 'torneo' | 'rankings' | 'profile' | 'admin'
export type RouteParams = Record<string, string>
export type Route = { name: RouteName; params: RouteParams }

type Pattern = { name: RouteName; param?: string; optional?: boolean }

const PATTERNS: Record<string, Pattern> = {
  login: { name: 'login' },
  avatar: { name: 'avatar' },
  menu: { name: 'menu' },
  lobby: { name: 'menu' }, // enlaces antiguos
  juegos: { name: 'juegos', param: 'game', optional: true },
  amigos: { name: 'amigos' },
  match: { name: 'match', param: 'id' },
  result: { name: 'result', param: 'id' },
  analisis: { name: 'analisis', param: 'id' },
  torneo: { name: 'torneo', param: 'id' },
  rankings: { name: 'rankings', param: 'game', optional: true },
  profile: { name: 'profile', param: 'uid' },
  admin: { name: 'admin' },
}

const FALLBACK: Route = { name: 'menu', params: {} }

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#/, '').split('/').filter((p) => p !== '')
  if (parts.length === 0) return { ...FALLBACK, params: {} }
  const pattern = Object.hasOwn(PATTERNS, parts[0]) ? PATTERNS[parts[0]] : undefined
  if (!pattern) return { ...FALLBACK, params: {} }
  const rest = parts.slice(1)
  if (!pattern.param) return rest.length === 0 ? { name: pattern.name, params: {} } : { ...FALLBACK, params: {} }
  if (rest.length === 0) return pattern.optional ? { name: pattern.name, params: {} } : { ...FALLBACK, params: {} }
  if (rest.length > 1) return { ...FALLBACK, params: {} }
  const value = decode(rest[0])
  if (!value) return { ...FALLBACK, params: {} }
  return { name: pattern.name, params: { [pattern.param]: value } }
}

/** Construye el hash de una ruta: routeHash('match', { id }) → '#/match/<id>'. */
export function routeHash(name: RouteName, params: RouteParams = {}): string {
  const p = PATTERNS[name].param
  const v = p ? params[p] : undefined
  return v ? `#/${name}/${encodeURIComponent(v)}` : `#/${name}`
}

const listeners = new Set<(r: Route) => void>()

function emit(): void {
  const r = parseRoute(window.location.hash)
  for (const cb of [...listeners]) {
    try {
      cb(r)
    } catch (err) {
      console.error('router: oyente con error', err)
    }
  }
}

let wired = false
function wire(): void {
  if (wired) return
  wired = true
  window.addEventListener('hashchange', emit)
}

/**
 * Va a una ruta ('#/menu', '/menu' o 'menu'). Con replace no deja entrada en
 * el historial. Si ya estamos en ella, avisa igualmente a los oyentes.
 */
export function navigate(route: string, opts: { replace?: boolean } = {}): void {
  const target = '#/' + route.replace(/^#?\/?/, '')
  if (window.location.hash === target) {
    emit()
    return
  }
  if (opts.replace) {
    history.replaceState(history.state, '', target)
    emit() // replaceState no dispara hashchange
  } else {
    window.location.hash = target
  }
}

export function currentRoute(): Route {
  return parseRoute(window.location.hash)
}

export function onRoute(cb: (r: Route) => void): () => void {
  wire()
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
