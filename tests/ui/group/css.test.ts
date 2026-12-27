import { describe, expect, it } from 'vitest'

// vitest vacía los .css importados: se leen los archivos (sin tipos de node en este proyecto).
const { readFileSync } = (await import('node:fs' as string)) as { readFileSync: (p: string, enc: string) => string }
const read = (file: string) => readFileSync(`src/ui/${file}`, 'utf8')
const [styles, album, group] = [read('styles.css'), read('album.css'), read('group/group.css')]

const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Selectores de una hoja, uno a uno (sin las cabeceras @ ni los pasos de animación). */
const selectors = (css: string): string[] =>
  [...css.matchAll(/([^{}]+)\{/g)]
    .map((m) => m[1].trim())
    .filter((s) => !s.startsWith('@'))
    .flatMap((s) => s.split(/,(?![^(]*\))/))
    .map((s) => s.trim())
    .filter((s) => !/^(\d+%|from|to)$/.test(s))

const classes = (selector: string): string[] => [...selector.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((m) => m[1])

describe('group.css no pisa otras pantallas', () => {
  it('las hojas se han leído', () => {
    expect([styles.length, album.length, group.length].every((n) => n > 1000)).toBe(true)
  })

  // Clases que ya definen las hojas comunes fuera del menú.
  const global = new Set(
    [styles, album].flatMap((css) => selectors(bare(css)).filter((s) => !s.includes('.screen-menu')).flatMap(classes)),
  )

  it('toda regla con una clase ajena está acotada al menú o a una clase propia', () => {
    const loose = selectors(bare(group)).filter((s) => {
      const used = classes(s)
      if (s.includes('.screen-menu') || !used.some((c) => global.has(c))) return false
      return used.every((c) => global.has(c))
    })
    expect(loose).toEqual([])
  })

  it('las clases del campo y de la ficha son propias', () => {
    const own = classes(selectors(bare(group)).join(' ')).filter((c) => /^(squad|fp|pc|gm|person|badge|silhouette)/.test(c))
    expect(own.length).toBeGreaterThan(20)
    expect(own.filter((c) => global.has(c))).toEqual([])
  })

  it('el campo no usa la clase .field de los formularios', () => {
    expect(classes(selectors(bare(group)).join(' ')).filter((c) => c === 'field' || c.startsWith('field-'))).toEqual([])
  })
})
