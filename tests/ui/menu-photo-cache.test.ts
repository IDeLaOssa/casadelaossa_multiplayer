import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ cb: null as null | ((d: string | null) => void), un: vi.fn(), watch: vi.fn() }))
vi.mock('../../src/core/menu-photo', () => ({
  watchMenuPhoto: (cb: (d: string | null) => void) => {
    h.watch()
    h.cb = cb
    return h.un
  },
}))

import { resetMenuPhotoCache, subscribeMenuPhoto } from '../../src/ui/menu-photo-cache'

describe('caché de la foto del menú', () => {
  beforeEach(() => {
    resetMenuPhotoCache()
    h.watch.mockReset()
    h.un.mockReset()
    h.cb = null
  })

  it('una sola suscripción compartida; no se cancela al salir y la siguiente visita recibe el valor sin volver a suscribir', () => {
    const a = vi.fn()
    const off = subscribeMenuPhoto(a)
    h.cb!('data:image/jpeg;base64,QUJD')
    expect(a).toHaveBeenCalledWith('data:image/jpeg;base64,QUJD')
    off()
    expect(h.un).not.toHaveBeenCalled()
    const b = vi.fn()
    subscribeMenuPhoto(b)
    expect(h.watch).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledWith('data:image/jpeg;base64,QUJD')
  })

  it('los cambios llegan a quien sigue escuchando, no a quien salió', () => {
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeMenuPhoto(a)
    subscribeMenuPhoto(b)
    h.cb!(null)
    offA()
    h.cb!('data:image/jpeg;base64,WFla')
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenLastCalledWith('data:image/jpeg;base64,WFla')
  })
})
