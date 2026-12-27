import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeAllModals, openModal } from '../../../src/ui/components/modal'
import { openPersonCard } from '../../../src/ui/group/person-card'

const data = { uid: 'ana', name: 'Ana', elo: 1200, duel: 'Aún no habéis jugado', best: null, canRetar: true, why: null }

describe('ficha con un diálogo encima', () => {
  const onClose = vi.fn()
  const open = () => openPersonCard({ data, sheet: false, anchor: () => null, onRetar: () => {}, onClose })
  const escape = (target: EventTarget) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

  afterEach(() => {
    closeAllModals()
    document.body.replaceChildren()
    onClose.mockReset()
  })

  it('Escape cierra solo el diálogo; el siguiente, la ficha', () => {
    open()
    const modal = openModal('Retar a Ana')
    escape(modal.dialog)
    modal.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(document.querySelector('dialog')).toBeNull()
    expect(document.querySelector('.person-card')).not.toBeNull()
    escape(document)
    expect(document.querySelector('.person-card')).toBeNull()
  })

  it('tocar dentro del diálogo no cierra la ficha', () => {
    open()
    const modal = openModal('Retar a Ana')
    modal.body.click()
    expect(onClose).not.toHaveBeenCalled()
  })
})
