import { describe, expect, it } from 'vitest'
import indexHtml from '../../index.html?raw'
import manifestJson from '../../public/manifest.webmanifest?raw'

describe('app instalable', () => {
  const html = indexHtml
  it('index.html enlaza manifiesto, icono de iOS y theme-color', () => {
    expect(html).toContain('rel="manifest"')
    expect(html).toContain('apple-touch-icon')
    expect(html).toContain('name="theme-color"')
    expect(html).toContain('apple-mobile-web-app-capable')
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="black"')
  })
  it('el manifiesto es JSON válido y standalone bajo la base del sitio', () => {
    const m = JSON.parse(manifestJson)
    expect(m.name).toBe('Casa de la Ossa')
    expect(m.short_name).toBe('La Ossa')
    expect(m.display).toBe('standalone')
    expect(m.start_url).toBe('/casadelaossa_multiplayer/')
    expect(m.scope).toBe('/casadelaossa_multiplayer/')
    expect(JSON.stringify(m.icons)).not.toContain('maskable')
    expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  })
})
