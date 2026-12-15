import { h } from '../dom'

export type Modal = { dialog: HTMLDialogElement; body: HTMLDivElement; close: () => void }

/** Diálogos abiertos y su forma de cancelarse (para cerrarlos al cambiar de pantalla). */
const open = new Set<() => void>()

/** Cancela todos los diálogos abiertos (las confirmaciones pendientes resuelven false). */
export function closeAllModals(): void {
  for (const cancel of [...open]) cancel()
}

/** Abre un diálogo modal (cierra con Escape → onClose). Se quita del DOM al cerrar. */
export function openModal(title: string, opts: { onClose?: () => void; className?: string } = {}): Modal {
  const titleId = `modal-${Math.random().toString(36).slice(2, 8)}`
  const body = h('div', { class: 'modal-body' })
  const dialog = h(
    'dialog',
    { class: `confirm-dialog modal ${opts.className ?? ''}`, 'aria-labelledby': titleId },
    h('h2', { id: titleId }, title),
    body,
  )
  let closed = false
  const cancel = (): void => {
    if (opts.onClose) opts.onClose()
    else close()
  }
  const close = (): void => {
    if (closed) return
    closed = true
    open.delete(cancel)
    if (typeof dialog.close === 'function' && dialog.open) dialog.close()
    dialog.remove()
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    cancel()
  })
  open.add(cancel)
  document.body.append(dialog)
  if (typeof dialog.showModal === 'function') dialog.showModal()
  else dialog.setAttribute('open', '')
  return { dialog, body, close }
}

/** Pregunta de sí/no. Resuelve true si confirma. */
export function confirmDialog(title: string, text: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const m = openModal(title, {
      onClose: () => {
        m.close()
        resolve(false)
      },
    })
    const ok = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button' }, okLabel)
    const cancel = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Cancelar')
    ok.addEventListener('click', () => {
      m.close()
      resolve(true)
    })
    cancel.addEventListener('click', () => {
      m.close()
      resolve(false)
    })
    m.body.append(h('p', {}, text), h('div', { class: 'row-actions' }, cancel, ok))
    cancel.focus()
  })
}
