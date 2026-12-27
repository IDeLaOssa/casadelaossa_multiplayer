import type { Avatar } from '../../core/types'

export type { Avatar }

/**
 * Opciones del avatar. Los índices (skin, hair, shoes) apuntan a estas listas;
 * los colores (hairColor, shirt, shorts) se guardan tal cual, en hex minúsculas.
 */
export const AVATAR_OPTIONS = {
  /** Tonos de piel, de claro a oscuro (índice = Avatar.skin). */
  skins: ['#f7dbc6', '#ecc19c', '#d6a077', '#b27b52', '#8a5a3b', '#5c3a26'],
  /** Peinados (índice = Avatar.hair). */
  hairStyles: [
    'Rapado', 'Corto', 'Cresta', 'Rizos', 'Melena', 'Coleta',
    // De futbolistas. Al añadir uno: dibujo en hair.ts y tope en firestore.rules.
    'Nazário', 'Nico', 'Lamine', 'Neymar', 'Pibe', 'Dinho', 'Haaland', 'Cucurella',
  ],
  hairColors: ['#1f1a17', '#4b2e1e', '#8c5a2b', '#e0b04a', '#efe1b0', '#c2461f', '#9aa1aa', '#e86fa8'],
  shirts: [
    '#e63946', '#f28c28', '#f4c430', '#3fae5a', '#1f8a70', '#2bb5c9',
    '#2f6fdb', '#1d3557', '#7b4fd6', '#d6418f', '#f4f1e8', '#2a2d34',
  ],
  shorts: [
    '#f4f1e8', '#2a2d34', '#1d3557', '#2f6fdb', '#e63946', '#3fae5a',
    '#f4c430', '#7b4fd6', '#8a8f98', '#1f8a70', '#f28c28', '#d6418f',
  ],
  /** Zapatillas (índice = Avatar.shoes). */
  shoes: ['Clásicas', 'Tacos', 'Botas altas', 'Running'],
} as const

const KEYS = ['skin', 'hair', 'hairColor', 'shirt', 'shorts', 'number', 'shoes'] as const

const intIn = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

const oneOf = (v: unknown, list: readonly string[]): boolean => typeof v === 'string' && list.includes(v)

/** Mismo criterio que firestore.rules, más: los colores deben ser de AVATAR_OPTIONS. */
export function isValidAvatar(a: unknown): a is Avatar {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return false
  const o = a as Record<string, unknown>
  const keys = Object.keys(o)
  if (keys.length !== KEYS.length || !KEYS.every((k) => k in o)) return false
  return (
    intIn(o.skin, 0, AVATAR_OPTIONS.skins.length - 1) &&
    intIn(o.hair, 0, AVATAR_OPTIONS.hairStyles.length - 1) &&
    oneOf(o.hairColor, AVATAR_OPTIONS.hairColors) &&
    oneOf(o.shirt, AVATAR_OPTIONS.shirts) &&
    oneOf(o.shorts, AVATAR_OPTIONS.shorts) &&
    intIn(o.number, 0, 99) &&
    intIn(o.shoes, 0, AVATAR_OPTIONS.shoes.length - 1)
  )
}

/** Avatar al azar (rand en [0, 1)). La camiseta y el pantalón nunca son del mismo color. */
export function randomAvatar(rand: () => number = Math.random): Avatar {
  const pick = (n: number): number => Math.min(n - 1, Math.floor(rand() * n))
  const shirt = AVATAR_OPTIONS.shirts[pick(AVATAR_OPTIONS.shirts.length)]
  const shortsChoices = AVATAR_OPTIONS.shorts.filter((c) => c !== shirt)
  return {
    skin: pick(6) as Avatar['skin'],
    hair: pick(AVATAR_OPTIONS.hairStyles.length) as Avatar['hair'],
    hairColor: AVATAR_OPTIONS.hairColors[pick(AVATAR_OPTIONS.hairColors.length)],
    shirt,
    shorts: shortsChoices[pick(shortsChoices.length)],
    number: pick(100),
    shoes: pick(4) as Avatar['shoes'],
  }
}
