import { describe, expect, it } from 'vitest'

describe('«Entrenar» alineado con «Retar»', () => {
  const rulesOf = (css: string) => [...css.matchAll(/^\s*(?:\.jc-actions )?\.jc-train \{[^}]*?margin: ([^;]+);/gm)].map((m) => m[1])

  it('en escritorio, sin margen lateral; en móvil, como estaba', async () => {
    const { readFileSync } = (await import('node:fs' as string)) as { readFileSync: (p: string, enc: string) => string }
    const rules = rulesOf(readFileSync('src/ui/album.css', 'utf8'))
    expect(rules).toEqual(['0 0 8px', '0 0 0 8px'])
  })
})
