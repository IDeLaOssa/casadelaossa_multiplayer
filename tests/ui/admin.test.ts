import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  stuck: null as null | ((l: unknown[]) => void),
  annul: vi.fn(async () => {}),
  compress: vi.fn(async (_f: Blob) => 'data:image/jpeg;base64,AAA'),
  save: vi.fn(async (_d: string) => {}),
  clear: vi.fn(async () => {}),
  photo: null as null | ((u: string | null) => void),
}))
vi.mock('../../src/ui/image', () => ({ compressImage: h.compress }))
vi.mock('../../src/core/menu-photo', () => ({
  saveMenuPhoto: h.save,
  clearMenuPhoto: h.clear,
  watchMenuPhoto: (cb: (u: string | null) => void) => {
    h.photo = cb
    return () => {}
  },
}))
vi.mock('../../src/core/admin', async () => {
  const real = await vi.importActual<typeof import('../../src/core/admin')>('../../src/core/admin')
  return {
    stuckMatches: real.stuckMatches,
    getAllowlist: vi.fn(async () => ({ emails: [], admins: [] })),
    saveAllowlist: vi.fn(),
    resetAvatar: vi.fn(),
    resolveDisputed: vi.fn(),
    annulMatch: h.annul,
    watchDisputed: () => () => {},
    watchStuckCandidates: (cb: (l: unknown[]) => void) => {
      h.stuck = cb
      return () => {}
    },
  }
})
vi.mock('../../src/core/users', () => ({
  watchUsers: (cb: (l: unknown[]) => void) => {
    cb([
      { uid: 'a', name: 'Ana', avatar: null },
      { uid: 'b', name: 'Bea', avatar: null },
    ])
    return () => {}
  },
}))
vi.mock('../../src/ui/components/modal', () => ({ confirmDialog: vi.fn(async () => true) }))

import { render } from '../../src/ui/screens/admin'

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })
const match = (id: string, status: string, createdAgo: number, finishedAgo: number | null = null) => ({
  id, game: 'chess', players: ['a', 'b'], status, reports: {},
  createdAt: ts(Date.now() - createdAgo), finishedAt: finishedAgo === null ? null : ts(Date.now() - finishedAgo),
})

describe('admin: partidas atascadas', () => {
  let host: HTMLElement
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.annul.mockClear()
  })
  afterEach(() => document.body.replaceChildren())

  it('lista las activas de hace más de 1 h y las terminadas sin aplicar, con Anular', async () => {
    const stop = render(host, { isAdmin: true })
    h.stuck!([match('nueva', 'active', 60_000), match('vieja', 'active', 2 * 3_600_000), match('fin', 'finished', 3_600_000, 600_000)])
    const items = [...host.querySelectorAll('.stuck [data-match]')].map((e) => (e as HTMLElement).dataset.match)
    expect(items).toEqual(['vieja', 'fin'])
    const btn = host.querySelector<HTMLButtonElement>('[data-match="fin"] button')!
    expect(btn.textContent).toBe('Anular')
    btn.click()
    await vi.waitFor(() => expect(h.annul).toHaveBeenCalledWith('fin'))
    stop()
  })

  it('sin atascadas lo dice', () => {
    const stop = render(host, { isAdmin: true })
    h.stuck!([match('nueva', 'active', 60_000)])
    expect(host.querySelector('.stuck')!.textContent).toBe('No hay partidas atascadas.')
    stop()
  })
})

describe('admin: foto del menú', () => {
  let host: HTMLElement
  let stop: () => void
  beforeEach(() => {
    host = document.createElement('div')
    document.body.replaceChildren(host)
    h.compress.mockReset().mockResolvedValue('data:image/jpeg;base64,AAA')
    h.save.mockReset().mockResolvedValue(undefined)
    h.clear.mockReset().mockResolvedValue(undefined)
    stop = render(host, { isAdmin: true })
  })
  afterEach(() => {
    stop()
    document.body.replaceChildren()
  })
  const choose = (type = 'image/png') => {
    const input = host.querySelector<HTMLInputElement>('#menu-photo-file')!
    const file = new File(['x'], 'f', { type })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change'))
    return file
  }
  const msg = () => host.querySelector('#adm-photo')!.parentElement!.querySelector('[role="status"]')!.textContent
  const preview = () => host.querySelector<HTMLImageElement>('.menu-photo-preview')!

  it('elegir un archivo guarda el resultado y muestra la vista previa', async () => {
    const file = choose()
    await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith('data:image/jpeg;base64,AAA'))
    expect(h.compress).toHaveBeenCalledWith(file)
    await vi.waitFor(() => expect(msg()).toBe('Foto guardada.'))
    expect(preview().hidden).toBe(false)
    expect(preview().getAttribute('src')).toBe('data:image/jpeg;base64,AAA')
  })

  it('deshabilita el input mientras guarda y lo reactiva al terminar', async () => {
    let release!: () => void
    h.save.mockReturnValue(new Promise<void>((r) => (release = r)))
    const input = host.querySelector<HTMLInputElement>('#menu-photo-file')!
    choose()
    await vi.waitFor(() => expect(h.save).toHaveBeenCalled())
    expect(input.disabled).toBe(true)
    release()
    await vi.waitFor(() => expect(msg()).toBe('Foto guardada.'))
    expect(input.disabled).toBe(false)
  })

  it('imagen demasiado grande: avisa y no guarda', async () => {
    h.compress.mockRejectedValue(new Error('imagen-demasiado-grande'))
    choose()
    await vi.waitFor(() => expect(msg()).toBe('La imagen es demasiado grande incluso comprimida.'))
    expect(h.save).not.toHaveBeenCalled()
  })

  it('archivo que no es imagen: avisa y no guarda', async () => {
    h.compress.mockRejectedValue(new Error('no-es-imagen'))
    choose('text/plain')
    await vi.waitFor(() => expect(msg()).toBe('Ese archivo no es una imagen.'))
    expect(h.save).not.toHaveBeenCalled()
  })

  it('si saveMenuPhoto falla, avisa y no muestra la vista previa', async () => {
    h.save.mockRejectedValue(new Error('boom'))
    choose()
    await vi.waitFor(() => expect(msg()).toBe('No se pudo guardar la foto.'))
    expect(preview().hidden).toBe(true)
  })

  it('Quitar foto llama a clearMenuPhoto', async () => {
    h.photo!('data:image/jpeg;base64,BBB')
    const btn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Quitar foto')!
    expect(btn.disabled).toBe(false)
    btn.click()
    await vi.waitFor(() => expect(h.clear).toHaveBeenCalled())
  })
})
